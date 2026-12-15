const test = require('node:test')
const assert = require('node:assert/strict')
const { anim } = require('./helpers/client-scene')
const demo = require('../public/demo.js')

test('demo script: ordered frames that play through the cursor and the scene', () => {
  const base = 1765800000000
  const { frames, duration } = demo.build(base)
  assert.deepEqual(demo.build(base), { frames, duration }, 'the script is deterministic')
  let cursor = null, scene = null, at = 0
  const played = [], sounds = []
  const seen = { tools: new Set(), labels: new Set(), x2: false, lost: false, kaseyAlert: false, cleared: false, visitor: false, walked: false, visitorWalked: false }
  for (const frame of frames) {
    assert.ok(frame.at >= at && frame.at < duration)
    const step = anim.effectsCursor(cursor, frame.snapshot)
    cursor = step.cursor
    played.push(...step.play)
    scene = anim.advance(scene, frame.snapshot, step.play, 0, false)
    sounds.push(...scene.sounds.map(sound => sound.name))
    // Play the scene forward to the next frame in 50 ms steps.
    const until = frames[frames.indexOf(frame) + 1]?.at ?? duration
    for (let t = frame.at; t < until; t += 50) {
      scene = anim.advance(scene, frame.snapshot, [], 50, false)
      sounds.push(...scene.sounds.map(sound => sound.name))
      seen.walked = seen.walked || scene.kasey.pose === 'walk'
      seen.visitorWalked = seen.visitorWalked || scene.visitors.some(v => v.pose === 'walk')
      for (const actor of Object.values(scene.actors)) {
        if (actor.bubble && !actor.bubble.dim) seen.tools.add(actor.bubble.text.split(' ')[0])
        seen.x2 = seen.x2 || actor.badge === 'x2'
        seen.lost = seen.lost || Boolean(actor.bubble?.dim)
      }
      seen.labels.add(scene.actors.codex.label)
      seen.visitor = seen.visitor || scene.visitors.some(v => v.mode === 'stay' && v.bubble)
      if (seen.kaseyAlert && !scene.kasey.alert) seen.cleared = true
      seen.kaseyAlert = seen.kaseyAlert || scene.kasey.alert
    }
    at = frame.at
    assert.equal(frame.snapshot.now, base + frame.at)
    assert.equal(JSON.stringify(frame.snapshot).includes('"output"'), false, 'snapshots carry no full outputs')
  }
  const ids = played.map(effect => effect.id)
  assert.deepEqual(ids, ids.slice().sort((a, b) => a - b))
  assert.equal(new Set(ids).size, ids.length)
  for (const kind of ['handoff', 'enter', 'leave', 'done', 'alert', 'footstep']) {
    assert.ok(played.some(effect => effect.t === kind), kind + ' is in the script')
  }
  assert.ok(played.some(effect => effect.t === 'done' && effect.actor === 'codex' && effect.label === 'Astra' && effect.ok))
  assert.ok(played.some(effect => effect.t === 'done' && effect.ok === false))
  for (const tool of ['Read', 'Edit', 'WebSearch']) assert.ok(seen.tools.has(tool), tool + ' showed in a bubble')
  for (const label of ['Codex', 'Astra', 'Astra + Sol', 'Sol']) assert.ok(seen.labels.has(label), label + ' on the name plate')
  for (const key of ['x2', 'lost', 'kaseyAlert', 'cleared', 'visitor', 'walked', 'visitorWalked']) assert.ok(seen[key], key)
  for (const name of ['handoff', 'done', 'alert', 'footstep']) assert.ok(sounds.includes(name), name + ' sound')
  // By the end everyone is back in place and the visitor has left.
  assert.equal(scene.kasey.job, null)
  assert.deepEqual(scene.visitors, [])
  const last = frames.at(-1)
  assert.equal(last.snapshot.board.total, 4)
  assert.equal(last.history.writer[0].output.startsWith('README updated.'), true)
  assert.equal(last.history.codex[0].ok, false)
  assert.equal(last.snapshot.actors.find(actor => actor.key === 'researcher').status, 'lost')
})
