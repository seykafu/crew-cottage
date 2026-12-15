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
  // The story of the meeting table, in the order it has to be told.
  const story = []
  // The whimsy the loop shows off: idle gags, the three ways of working, and the flourishes.
  const whimsy = { gags: new Set(), phases: new Set(), thoughts: new Set(), motes: new Set(), most: 0, aha: false }
  const tell = (what, when) => { if (when && !story.includes(what)) story.push(what) }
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
      const crew = Object.values(scene.actors), job = scene.kasey.job
      tell('everyone at the table', crew.length === 7 && crew.every(a => a.where === 'table') && !scene.gateOpen)
      tell('a handoff across the table', job?.phase === 'give' && job.across && job.to === 'writer')
      tell('the agent walks to its desk', scene.actors.writer.where === 'toDesk' && scene.actors.writer.carrying)
      tell('and works there', scene.actors.writer.where === 'desk' && scene.actors.writer.pose === 'sit' && Boolean(scene.actors.writer.bubble))
      tell('a second agent in parallel', scene.actors.writer.pose === 'sit' && scene.actors.researcher.pose === 'sit')
      tell('Kasey walks out to a desk', scene.gateOpen && job?.phase === 'out' && job.to === 'researcher')
      tell('and hands over there', job?.phase === 'give' && !job.across && job.to === 'researcher')
      tell('a finish at the desk', scene.actors.writer.pose === 'celebrate' && scene.actors.writer.where === 'desk')
      tell('and the walk back', scene.actors.writer.where === 'toTable' && scene.actors.writer.pose === 'walk')
      tell('to the table', story.includes('and the walk back') && scene.actors.writer.where === 'table')
      tell('a visitor waits at the gate', scene.visitors.some(v => v.mode === 'wait') && job?.to === 'visitor' && !scene.gateOpen)
      tell('and goes to the hot desk', scene.visitors.some(v => v.mode === 'stay' && v.pose === 'sit'))
      tell('an alert', scene.kasey.alert)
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
      let gags = scene.kasey.gag ? 1 : 0
      if (scene.kasey.gag) whimsy.gags.add('kasey ' + scene.kasey.gag.name)
      for (const [key, actor] of Object.entries(scene.actors)) {
        if (actor.gag) {
          gags++
          whimsy.gags.add(key + ' ' + actor.gag.name)
          assert.equal(actor.where, 'table')
        }
        if (actor.phase) whimsy.phases.add(key + ' ' + actor.phase)
        if (actor.thought) whimsy.thoughts.add(actor.thought.kind)
        whimsy.aha = whimsy.aha || (scene.crew[key].ahaAt != null && scene.t - scene.crew[key].ahaAt < anim.AHA_MS)
      }
      for (const visitor of scene.visitors) if (visitor.phase) whimsy.phases.add('visitor ' + visitor.phase)
      for (const mote of scene.particles) whimsy.motes.add(mote.kind)
      whimsy.most = Math.max(whimsy.most, scene.particles.length)
      assert.ok(gags <= 2, 'never more than two gags at once')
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
  assert.deepEqual(story, ['everyone at the table', 'a handoff across the table', 'the agent walks to its desk', 'and works there',
    'a second agent in parallel', 'Kasey walks out to a desk', 'and hands over there', 'a finish at the desk', 'and the walk back',
    'to the table', 'a visitor waits at the gate', 'and goes to the hot desk', 'an alert'])
  // By the end Kasey is back in the hole, the visitor has left, and everyone but the one who was
  // lost track of is standing at the table again.
  assert.equal(scene.kasey.job, null)
  assert.equal(scene.gateOpen, false)
  assert.deepEqual(scene.visitors, [])
  for (const [key, actor] of Object.entries(scene.actors)) assert.equal(actor.where, key === 'researcher' ? 'desk' : 'table', key)
  const last = frames.at(-1)
  assert.equal(last.snapshot.board.total, 5)
  // A few idle gags, each way of working, a tool's sparkle and a finish with confetti.
  assert.ok(whimsy.gags.size >= 5, 'idle gags in the loop: ' + [...whimsy.gags])
  assert.ok([...whimsy.gags].some(gag => gag.startsWith('kasey ')), 'one of them is Kasey\'s')
  for (const phase of ['writer tool', 'writer thinking', 'researcher tool', 'researcher waiting', 'deep-researcher tool', 'codex thinking', 'visitor tool']) {
    assert.ok(whimsy.phases.has(phase), phase)
  }
  assert.deepEqual([...whimsy.thoughts].sort(), ['think', 'wait'])
  for (const kind of ['fleck', 'page', 'star', 'glyph', 'confetti']) assert.ok(whimsy.motes.has(kind), kind + ' motes')
  assert.equal(whimsy.aha, true, 'a tool finished with a sparkle')
  assert.ok(whimsy.most <= anim.MAX_PARTICLES)
  // And the same loop in a calm room shows none of it.
  let calm = null, calmCursor = null
  for (const frame of frames) {
    const step = anim.effectsCursor(calmCursor, frame.snapshot)
    calmCursor = step.cursor
    calm = anim.advance(calm, frame.snapshot, step.play, 0, false, undefined, true)
    const until = frames[frames.indexOf(frame) + 1]?.at ?? duration
    for (let t = frame.at; t < until; t += 50) {
      calm = anim.advance(calm, frame.snapshot, [], 50, false, undefined, true)
      assert.equal(calm.particles.length, 0)
      assert.ok(!calm.kasey.gag && Object.values(calm.actors).every(actor => !actor.gag && !actor.tweak && !actor.thought))
    }
  }
  assert.equal(last.history.writer[0].output.startsWith('README updated.'), true)
  assert.equal(last.history.codex[0].ok, false)
  assert.equal(last.snapshot.actors.find(actor => actor.key === 'researcher').status, 'lost')
})
