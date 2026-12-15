;(function (root) {
  'use strict'

  const key = 'crew-cottage.sound'
  const levels = { handoff: 0.28, done: 0.3, alert: 0.25, footstep: 0.045 }
  const intervals = { footstep: 250, alert: 3000 }

  function synth(ctx, name) {
    const now = ctx.currentTime
    function envelope(source, start, duration, peak) {
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(peak, start + 0.006)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)
      source.connect(gain)
      gain.connect(ctx.destination)
    }
    function tone(hz, delay, duration, peak, end = hz) {
      const osc = ctx.createOscillator()
      const start = now + delay
      osc.frequency.setValueAtTime(hz, start)
      osc.frequency.exponentialRampToValueAtTime(end, start + duration)
      envelope(osc, start, duration, peak)
      osc.start(start)
      osc.stop(start + duration)
    }
    if (name === 'handoff') {
      const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.18), ctx.sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      const noise = ctx.createBufferSource()
      noise.buffer = buffer
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.setValueAtTime(1800, now)
      filter.frequency.exponentialRampToValueAtTime(350, now + 0.16)
      noise.connect(filter)
      envelope(filter, now, 0.18, 0.28)
      noise.start(now)
    } else if (name === 'done') {
      tone(660, 0, 0.3, 0.095)
      tone(880, 0.11, 0.42, 0.085)
    } else if (name === 'alert') {
      tone(780, 0, 0.2, 0.075)
      tone(780, 0.19, 0.2, 0.075)
    } else if (name === 'thud') tone(145, 0, 0.24, 0.11, 48)
    else tone(105, 0, 0.075, 0.035, 55)
  }

  function createAudio({ storage, createContext, fetch, now, hidden, changed, fallback = synth }) {
    let enabled = false
    try { enabled = storage.getItem(key) === 'on' } catch {}
    let ctx, sources, music
    const buffers = new Map(), last = new Map(), loading = new Set()
    const active = () => enabled && ctx && !hidden()

    function sample(name) {
      const node = ctx.createBufferSource()
      node.buffer = buffers.get(name)
      const gain = ctx.createGain()
      node.connect(gain)
      gain.connect(ctx.destination)
      if (name === 'music') {
        node.loop = true
        gain.gain.setValueAtTime(0, ctx.currentTime)
        gain.gain.linearRampToValueAtTime(0.12, ctx.currentTime + 2)
      } else gain.gain.value = levels[name]
      node.start()
      return node
    }

    function startMusic() {
      if (active() && !music && buffers.has('music')) music = sample('music')
    }

    async function load(name, path) {
      if (loading.has(name)) return
      loading.add(name)
      try {
        const response = await fetch('/assets/' + path)
        if (!response.ok) return
        buffers.set(name, await ctx.decodeAudioData(await response.arrayBuffer()))
        startMusic()
      } catch {
        // Unavailable or unsupported codec. Effects already use the synth until decoded.
      }
    }

    // Suspend the shared clock so the loop resumes at the same sample after a tab switch.
    function sync() {
      if (!ctx) return
      if (!active()) {
        ctx.suspend().catch(() => {})
        return
      }
      ctx.resume().catch(() => {})
      if (sources) for (const [name, path] of Object.entries(sources)) load(name, path)
      startMusic()
    }
    function gesture() {
      if (!enabled) return
      if (!ctx) {
        try { ctx = createContext() } catch { return }
      }
      sync()
    }
    function setEnabled(value) {
      enabled = value === true
      try { storage.setItem(key, enabled ? 'on' : 'off') } catch {}
      changed?.(enabled)
      if (enabled) gesture()
      else sync()
    }
    function play(name, detail) {
      if (!active() || !Object.hasOwn(levels, name)) return
      const time = now()
      if (time - (last.get(name) ?? -Infinity) < (intervals[name] ?? 0)) return
      last.set(name, time)
      if (name === 'done' && detail?.ok === false) fallback(ctx, 'thud')
      else if (buffers.has(name)) sample(name)
      else fallback(ctx, name)
    }
    return {
      play, setEnabled, gesture, sync,
      setSources(value) { sources = value; sync() },
      get enabled() { return enabled }
    }
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { createAudio }
    return
  }
  const button = document.querySelector('#sound')
  function changed(on) {
    button.setAttribute('aria-pressed', String(on))
    button.textContent = on ? 'Sound on' : 'Sound off'
  }
  let storage
  try { storage = root.localStorage } catch {}
  const audio = root.CrewCottageAudio = createAudio({
    storage, changed, now: () => performance.now(), hidden: () => document.hidden,
    createContext: () => new AudioContext(), fetch: path => fetch(path)
  })
  changed(audio.enabled)
  button.addEventListener('click', () => audio.setEnabled(!audio.enabled))
  if (audio.enabled) {
    function unlock() {
      document.removeEventListener('pointerdown', unlock)
      document.removeEventListener('keydown', unlock)
      audio.gesture()
    }
    document.addEventListener('pointerdown', unlock)
    document.addEventListener('keydown', unlock)
  }
  document.addEventListener('visibilitychange', audio.sync)
})(globalThis)
