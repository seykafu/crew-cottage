const test = require('node:test')
const assert = require('node:assert/strict')
const { createAudio } = require('../public/audio')

function setup(saved) {
  const calls = []
  let time = 0, hidden = false
  const ctx = {
    currentTime: 10,
    async resume() { calls.push('resume') },
    async suspend() { calls.push('suspend') },
    async decodeAudioData(value) {
      if (value.includes('bad')) throw Error('unsupported')
      return value
    },
    createGain() {
      return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime(...args) { calls.push(args) } } }
    },
    createBufferSource() {
      return { connect() {}, start() { calls.push([this.buffer, !!this.loop]) } }
    }
  }
  const storage = { 'crew-cottage.sound': saved, getItem(k) { return this[k] }, setItem(k, v) { this[k] = v } }
  const audio = createAudio({
    storage, now: () => time, hidden: () => hidden,
    createContext() { calls.push('create'); return ctx },
    fetch: async url => ({ ok: !url.includes('missing'), arrayBuffer: async () => url }),
    fallback: (_, name) => calls.push(name)
  })
  return { audio, calls, storage, at(t) { time = t }, hide(value) { hidden = value; audio.sync() } }
}

test('off by default, remembered on waits for a gesture and reuses one context', () => {
  const { audio, calls, storage } = setup()
  audio.gesture()
  audio.play('done')
  assert.equal(audio.enabled, false)
  assert.deepEqual(calls, [])
  audio.setEnabled(true)
  const next = setup(storage['crew-cottage.sound'])
  assert.equal(next.audio.enabled, true)
  next.audio.play('alert')
  assert.deepEqual(next.calls, [])
  next.audio.gesture()
  assert.deepEqual(next.calls, ['create', 'resume'])
  audio.setEnabled(false)
  audio.play('handoff')
  assert.equal(storage['crew-cottage.sound'], 'off')
  audio.setEnabled(true)
  assert.deepEqual(calls, ['create', 'resume', 'suspend', 'resume'])
})

test('independent alert and footstep throttles include the exact boundary', () => {
  const { audio, calls, at } = setup('on')
  audio.gesture()
  for (const t of [0, 249, 250, 2999, 3000]) {
    at(t)
    audio.play('alert')
    audio.play('footstep')
  }
  assert.deepEqual(calls.slice(2), ['alert', 'footstep', 'footstep', 'footstep', 'alert'])
})

test('decoded samples, failed fetch/decode, failed done, loop fade and tab suspension', async () => {
  const { audio, calls, hide } = setup('on')
  audio.setSources({ music: 'music.m4a', done: 'done.wav', alert: 'bad.wav', handoff: 'missing.wav' })
  audio.gesture()
  await new Promise(resolve => setImmediate(resolve))
  audio.play('done')
  audio.play('done', { ok: false })
  audio.play('handoff')
  audio.play('alert')
  hide(true)
  audio.play('done')
  hide(false)
  assert.deepEqual(calls.slice(2), [[0.12, 12], ['/assets/music.m4a', true],
    ['/assets/done.wav', false], 'thud', 'handoff', 'alert', 'suspend', 'resume'])
})

test('synth fallback schedules filtered noise, pairs of notes and low thumps without music', () => {
  const starts = []
  const param = { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} }
  function node(kind) {
    return { connect() {}, frequency: param, gain: param, start(time) { starts.push([kind, time]) }, stop() {} }
  }
  const audio = createAudio({
    createContext: () => ({
      currentTime: 0, sampleRate: 44100, async resume() {},
      createGain: () => node('gain'), createOscillator: () => node('tone'),
      createBufferSource: () => node('noise'), createBiquadFilter: () => node('filter'),
      createBuffer: (_, length) => ({ getChannelData: () => new Float32Array(length) })
    }),
    now: () => 0, hidden: () => false
  })
  audio.setEnabled(true)
  for (const name of ['music', 'handoff', 'done', 'alert', 'footstep']) audio.play(name)
  audio.play('done', { ok: false })
  assert.deepEqual(starts, [['noise', 0], ['tone', 0], ['tone', 0.11], ['tone', 0],
    ['tone', 0.19], ['tone', 0], ['tone', 0]])
})
