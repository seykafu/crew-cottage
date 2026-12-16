const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { anim, actor, snapshot } = require('./helpers/client-scene')
const { advance, layout, gagsAt, gagFor, gagMs, repertoire, workPhase, calmRoom, GAG_SLOT_MS, MAX_GAGS, MAX_PARTICLES } = anim

const crew = Object.keys(layout.table.sides)
const performers = Object.keys(repertoire)
const everyone = (fields = {}, more = {}) => snapshot(Object.assign({ actors: crew.map(key => actor(key, fields[key])) }, more))
const tool = (name, detail = '') => ({ tool: name, detail, text: (name + ' ' + detail).trim() })
const working = (bubble, fields = {}) => Object.assign({ status: 'working', count: 1, runs: [{ id: 'run' }], bubble: bubble ?? { tool: null, detail: '', text: 'thinking' } }, fields)
const withDog = { tiles: { frames: { dog: [0, 0, 48, 36] } } }

// Every gag on the schedule from 0 to `until`, in order: [{ who, name, start, ms }].
function schedule(until) {
  const seen = new Map()
  for (let t = 0; t < until; t += 100) {
    for (const gag of gagsAt(t)) seen.set(gag.who + '@' + gag.start, { who: gag.who, name: gag.name, start: gag.start, ms: gag.ms })
  }
  return [...seen.values()].sort((a, b) => a.start - b.start)
}
// The first gag down for `who` at or after `from` (optionally one by name).
function next(who, from = 0, name) {
  const gag = schedule(from + 3600000).find(g => g.who === who && g.start >= from && (!name || g.name === name))
  assert.ok(gag, 'a gag for ' + who)
  return gag
}
// A scene `ms` old in which `snap` has held all along, then every 50 ms step up to `until`.
function play(snap, from, until, { reduced = false, assets, calm = false, effects = [] } = {}) {
  let scene = advance(null, snap, [], 0, reduced, assets, calm)
  scene = advance(scene, snap, effects, from, reduced, assets, calm)
  const scenes = [scene]
  while (scene.t < until) scenes.push(scene = advance(scene, snap, [], 50, reduced, assets, calm))
  return scenes
}
// Everything whimsy adds to a scene, so that what is left can be compared.
function plain(scene) {
  const copy = JSON.parse(JSON.stringify(scene))
  for (const key of ['particles', 'pets', 'greet', 'parents', 'roam']) delete copy[key]
  for (const who of [copy.kasey, ...Object.values(copy.actors), ...copy.visitors, ...Object.values(copy.crew)]) {
    for (const key of ['gag', 'tweak', 'thought', 'phase', 'idleSince', 'was', 'back', 'tool', 'ahaAt', 'tooling']) delete who[key]
  }
  return copy
}
// How many performers are in the middle of a gag in this scene.
function gagsIn(scene) {
  const { cat, dog } = scene.pets
  return Object.values(scene.actors).filter(a => a.gag).length + (scene.kasey.gag ? 1 : 0) +
    (cat.ear || cat.tall || scene.particles.some(m => m.who === 'cat') ? 1 : 0) +
    (dog.wag || dog.up || scene.particles.some(m => m.who === 'dog') ? 1 : 0)
}
const still = scene => {
  assert.deepEqual(scene.particles, [])
  assert.deepEqual(scene.pets, { cat: { ear: false, tall: false }, dog: { wag: false, up: false, until: 0 } })
  assert.equal(scene.greet, null)
  for (const who of [scene.kasey, ...Object.values(scene.actors), ...scene.visitors]) {
    assert.equal(who.gag ?? null, null)
    assert.equal(who.tweak, null)
    assert.equal(who.thought ?? null, null)
  }
}

test('gags: the schedule is the same for a given time and performer, however it is asked', () => {
  const fresh = () => {
    delete require.cache[require.resolve('../public/anim.js')]
    return require('../public/anim.js')
  }
  const other = fresh()
  for (let t = 0; t < 600000; t += 700) {
    assert.deepEqual(gagsAt(t), gagsAt(t))
    assert.deepEqual(other.gagsAt(t), gagsAt(t), 'a newly loaded copy agrees at ' + t)
    for (const who of performers) assert.deepEqual(gagFor(who, t), gagsAt(t).find(gag => gag.who === who) ?? null)
  }
  // Asked out of order, and in the middle of a gag: the same gag, further along.
  const gag = next('builder')
  const early = gagFor('builder', gag.start), late = gagFor('builder', gag.start + gag.ms - 1)
  assert.deepEqual([early.name, early.start, early.ms, early.at], [gag.name, gag.start, gag.ms, 0])
  assert.deepEqual([late.name, late.start, late.at], [gag.name, gag.start, gag.ms - 1])
  assert.equal(gagFor('builder', gag.start - 1), null)
  assert.equal(gagFor('builder', gag.start + gag.ms), null)
  // Two that the demo relies on: a change to the hashing shows up here first.
  assert.deepEqual(next('kasey'), { who: 'kasey', name: 'stretch', start: 9800, ms: 1800 })
  assert.deepEqual(next('builder'), { who: 'builder', name: 'hop', start: 34000, ms: 1000 })
  for (const odd of [-1, NaN, Infinity, undefined]) assert.deepEqual(gagsAt(odd), [])
  assert.equal(gagFor('nobody', 9800), null)
})

test('gags: one to three seconds each, 20 to 60 seconds apart, never more than two at once', () => {
  const hours = 2 * 3600000
  const all = schedule(hours)
  for (let t = 0; t < hours; t += 100) assert.ok(gagsAt(t).length <= MAX_GAGS, 'at ' + t)
  assert.equal(MAX_GAGS, 2)
  for (const gag of all) {
    assert.equal(gag.ms, gagMs[gag.name])
    assert.ok(gag.ms >= 1000 && gag.ms <= 3000, gag.name + ' lasts ' + gag.ms)
    const slot = Math.floor(gag.start / GAG_SLOT_MS)
    assert.ok(gag.start + gag.ms <= (slot + 1) * GAG_SLOT_MS, 'a gag ends in the slot it began in')
  }
  for (const name of new Set(Object.values(repertoire).flat())) assert.ok(gagMs[name] >= 1000 && gagMs[name] <= 3000, name)
  for (const who of performers) {
    const mine = all.filter(gag => gag.who === who)
    const gaps = mine.slice(1).map((gag, i) => gag.start - mine[i].start).sort((a, b) => a - b)
    assert.ok(gaps[0] >= 20000, who + ' plays again after ' + gaps[0])
    // Now and then the cap drops a turn; nine times in ten the wait is under a minute.
    assert.ok(gaps[Math.floor(gaps.length * 0.9)] <= 60000, who + ' usually waits under a minute')
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length
    assert.ok(mean >= 30000 && mean <= 50000, who + ' plays every ' + mean)
    assert.deepEqual([...new Set(mine.map(gag => gag.name))].sort(), repertoire[who].slice().sort(), who + ' gets through its whole repertoire')
  }
  // Personality: at least two gags of its own for everyone, which nobody else has.
  for (const who of performers) {
    const others = performers.filter(p => p !== who).flatMap(p => repertoire[p])
    const own = repertoire[who].filter(name => !others.includes(name) || ['cat', 'dog'].includes(who))
    assert.ok(own.length >= 2, who + ' has ' + own)
    assert.ok(repertoire[who].length >= 3)
  }
  // The room is never in step: the performers' turns are spread out, not bunched.
  const firsts = performers.map(who => next(who).start)
  assert.ok(new Set(firsts).size >= performers.length - 2, String(firsts))
  assert.ok(Math.max(...firsts) - Math.min(...firsts) > 20000)
})

test('gags: an idle room plays them, two at most, and each leaves the model as it was', () => {
  const snap = everyone()
  let scene = advance(null, snap, [], 0, false, withDog), calm = advance(null, snap, [], 0, false, withDog, true)
  const played = new Set()
  for (let t = 0; t < 400000; t += 50) {
    scene = advance(scene, snap, [], 50, false, withDog)
    calm = advance(calm, snap, [], 50, false, withDog, true)
    assert.ok(gagsIn(scene) <= 2, 'at ' + scene.t)
    assert.ok(scene.particles.length <= MAX_PARTICLES)
    for (const [who, a] of [['kasey', scene.kasey], ...Object.entries(scene.actors)]) {
      if (!a.gag) {
        assert.equal(a.tweak, null)
        continue
      }
      played.add(who + ' ' + a.gag.name)
      const due = gagFor(who, scene.t)
      assert.deepEqual(a.gag, { name: due.name, at: due.at, ms: due.ms })
      for (const key of ['lift', 'squash']) assert.ok(Number.isInteger(a.tweak[key]) && Math.abs(a.tweak[key]) <= 4, 'whole pixels')
    }
    for (const m of scene.particles) assert.ok(Number.isInteger(m.x) && Number.isInteger(m.y) && Number.isInteger(m.v), 'whole pixels')
    if (t % 1000 === 0) assert.deepEqual(plain(scene), plain(calm), 'whimsy only adds to the scene')
  }
  for (const who of ['kasey', ...crew]) {
    for (const name of repertoire[who]) assert.ok(played.has(who + ' ' + name), who + ' ' + name + ' played')
  }
  // The scene itself does not grow while the room idles.
  assert.ok(JSON.stringify(scene).length < JSON.stringify(calm).length + 4000)
})

test('gags: the pets have theirs, and the dog only where there is a dog', () => {
  const ear = next('cat', 0, 'ear'), stretch = next('cat', 0, 'stretch'), purr = next('cat', 0, 'purr')
  assert.ok(play(everyone(), ear.start - 100, ear.start + ear.ms).some(s => s.pets.cat.ear))
  assert.ok(play(everyone(), stretch.start - 100, stretch.start + stretch.ms).some(s => s.pets.cat.tall))
  assert.ok(play(everyone(), purr.start - 100, purr.start + purr.ms).some(s => s.particles.some(m => m.kind === 'z' && m.who === 'cat')))
  for (const name of ['wag', 'perk', 'snooze']) {
    const gag = next('dog', 0, name)
    const shows = s => name === 'wag' ? s.pets.dog.wag : name === 'perk' ? s.pets.dog.up : s.particles.some(m => m.who === 'dog')
    assert.ok(play(everyone(), gag.start - 100, gag.start + gag.ms, { assets: withDog }).some(shows), name)
    assert.ok(!play(everyone(), gag.start - 100, gag.start + gag.ms).some(shows), 'no dog art, no ' + name)
  }
  // Somebody walking past: the dog lifts its head and wags, and settles again afterwards.
  const busy = everyone({ composer: working(tool('Bash', 'ls')) })
  let scene = advance(advance(null, everyone(), [], 0, false, withDog), everyone(), [], 200, false, withDog)
  let looked = false, plainLooked = false
  let bare = advance(advance(null, everyone(), [], 0, false), everyone(), [], 200, false)
  for (let i = 0; i < 200 && !(scene.actors.composer.where === 'desk' && scene.t > 3000); i++) {
    scene = advance(scene, busy, [], 50, false, withDog)
    bare = advance(bare, busy, [], 50, false)
    if (scene.actors.composer.moving && !gagFor('dog', scene.t)) looked = looked || scene.pets.dog.up
    plainLooked = plainLooked || bare.pets.dog.up
  }
  assert.equal(looked, true, 'the dog watches the composer go by')
  assert.equal(plainLooked, false)
  for (let i = 0; i < 40; i++) scene = advance(scene, busy, [], 50, false, withDog)
  if (!gagFor('dog', scene.t)) assert.deepEqual([scene.pets.dog.up, scene.pets.dog.wag], [false, false])
})

test('gags: none for anyone walking, lost, alerted, working or only just arrived', () => {
  for (const who of crew) {
    const gag = next(who, 20000)
    const during = (snap, options) => play(snap, gag.start - 100, gag.start + gag.ms + 100, options)
    // Idle all along: it plays, from its first moment to its last and no longer.
    const idle = during(everyone())
    for (const scene of idle) {
      const due = scene.t >= gag.start && scene.t < gag.start + gag.ms
      assert.equal(Boolean(scene.actors[who].gag), due, who + ' at ' + scene.t)
      if (due) assert.equal(scene.actors[who].gag.name, gag.name)
    }
    const never = (snap, why, options) => {
      for (const scene of during(snap, options)) {
        assert.equal(scene.actors[who].gag, null, who + ' ' + why)
        if (!scene.actors[who].phase) assert.ok(!scene.particles.some(m => m.who === who), who + ' ' + why + ': no motes')
      }
    }
    never(everyone({ [who]: { alert: { kind: 'permission_prompt' } } }), 'showing an alert')
    never(everyone({ [who]: { status: 'lost', count: 1, bubble: { tool: null, detail: '', text: 'lost track' } } }), 'lost')
    never(everyone({ [who]: working() }), 'working')
    never(everyone({ [who]: { status: 'handed', count: 1, runs: [{ id: 'run' }] } }), 'handed a run')
    never(everyone(), 'with reduced motion', { reduced: true })
    never(everyone(), 'in a calm room', { calm: true })

    // Walking: sent to a desk just before the gag, and called back in the middle of it.
    let scene = play(everyone(), gag.start - 300, gag.start - 300).at(-1)
    const busy = everyone({ [who]: working(tool('Read', 'a.md')) })
    const walked = []
    while (scene.t < gag.start + 200) walked.push(scene = advance(scene, busy, [], 50, false))
    assert.ok(walked.some(s => s.actors[who].moving), who + ' sets off')
    while (scene.t < gag.start + gag.ms + 4000) walked.push(scene = advance(scene, everyone(), [], 50, false))
    assert.ok(walked.some(s => s.actors[who].where === 'toTable' && s.actors[who].moving), who + ' walks back')
    for (const s of walked) {
      if (s.actors[who].moving || s.actors[who].where !== 'table') assert.equal(s.actors[who].gag, null, who + ' walking')
      // Back before its gag was over: too late to join in.
      if (s.actors[who].gag) assert.notEqual(s.actors[who].gag.name, gag.name)
    }
  }
  // Kasey: not while he has a handoff to make, an alert, or a walk ahead of him.
  const gag = next('kasey', 20000)
  const quiet = play(everyone(), gag.start - 100, gag.start + gag.ms)
  assert.ok(quiet.some(s => s.kasey.gag?.name === gag.name))
  const prompt = everyone({}, { kasey: { status: 'working', sessions: [{ sid: 's', title: 'x', alert: { kind: 'permission_prompt' } }] } })
  const alerted = play(prompt, gag.start - 100, gag.start + gag.ms)
  assert.ok(alerted.every(s => s.kasey.alert && !s.kasey.gag), 'not while he shows an alert')
  const handoff = { id: 1, at: 0, t: 'handoff', from: 'kasey', to: 'researcher', runId: 'run', slot: 0 }
  const giving = play(everyone({ researcher: { status: 'handed', count: 1, runs: [{ id: 'run' }] } }), gag.start - 100, gag.start + gag.ms, { effects: [handoff] })
  assert.ok(giving.some(s => s.kasey.job || s.kasey.path), 'he is on his way')
  for (const s of giving) if (s.kasey.job || s.kasey.path || s.kasey.queue.length) assert.equal(s.kasey.gag, null)
})

test('a wave: two neighbours greet as one comes back, and nothing else plays over it', () => {
  // Find a quiet stretch, so that the wave is not crowded out by the schedule.
  const all = schedule(600000)
  let from = 60000
  while (all.some(gag => gag.start + gag.ms > from - 500 && gag.start < from + 9000)) from += 500
  const busy = everyone({ writer: working(tool('Edit', 'a.md')) })
  let scene = advance(advance(null, busy, [], 0, false), busy, [], from, false)
  assert.equal(scene.actors.writer.where, 'desk')
  const scenes = []
  while (scene.t < from + 9000) scenes.push(scene = advance(scene, everyone(), [], 50, false))
  const waving = scenes.filter(s => s.actors.writer.gag?.name === 'wave')
  assert.ok(waving.length >= 20 && waving.length <= 25, 'about ' + anim.WAVE_MS + ' ms of it: ' + waving.length)
  const mate = ['builder', 'researcher'].find(key => waving[0].actors[key].gag?.name === 'wave')
  assert.ok(mate, 'a neighbour waves back')
  for (const s of waving) {
    assert.equal(s.actors.writer.where, 'table')
    assert.equal(s.actors.writer.moving, false)
    assert.equal(s.actors[mate].gag.name, 'wave')
    assert.equal(gagsIn(s), 2)
    assert.ok(s.particles.filter(m => m.kind === 'wave').length === 2)
  }
  assert.notEqual(waving[0].actors.writer.tweak.dir, layout.table.sides.writer.dir, 'they turn to each other')
  for (const s of scenes) assert.ok(gagsIn(s) <= 2)
  // With a gag already playing as they arrive, nobody waves.
  const gag = next('researcher', 60000)
  scene = advance(advance(null, busy, [], 0, false), busy, [], gag.start - 2600, false)
  let waved = false, arrivedDuring = false
  while (scene.t < gag.start + gag.ms + 3000) {
    const was = scene.actors.writer.where
    scene = advance(scene, everyone(), [], 50, false)
    if (was === 'toTable' && scene.actors.writer.where === 'table') arrivedDuring = Boolean(scene.actors.researcher.gag)
    waved = waved || scene.actors.writer.gag?.name === 'wave'
    assert.ok(gagsIn(scene) <= 2)
  }
  if (arrivedDuring) assert.equal(waved, false)
})

test('working phases: thinking, using a tool, waiting on a child run', () => {
  assert.equal(workPhase('working', tool('Edit'), false), 'tool')
  assert.equal(workPhase('working', tool('Edit'), true), 'tool', 'a tool in flight wins over a child run')
  assert.equal(workPhase('working', { tool: null, detail: '', text: 'thinking' }, false), 'thinking')
  assert.equal(workPhase('working', null, false), 'thinking')
  assert.equal(workPhase('working', { tool: '', text: 'thinking' }, true), 'waiting')
  assert.equal(workPhase('handed', null, true), 'handed')
  for (const status of ['idle', 'lost', 'nonsense', undefined]) assert.equal(workPhase(status, tool('Edit'), true), null)

  const at = snap => play(snap, 5000, 9000)
  // A tool in flight: the typing bob and the motes of the trade, and no thought bubble.
  for (const who of crew.filter(key => key !== 'codex')) {
    const scenes = at(everyone({ [who]: working(tool('Edit', 'a.md')) }))
    for (const s of scenes) {
      assert.equal(s.actors[who].phase, 'tool')
      assert.equal(s.actors[who].thought, null)
      assert.equal(s.actors[who].tweak.frame, null, 'the sit frames keep cycling')
      assert.ok(s.actors[who].tweak.squash === 0 || s.actors[who].tweak.squash === -1)
    }
    assert.ok(scenes.some(s => s.actors[who].tweak.squash === -1) && scenes.some(s => s.actors[who].tweak.squash === 0), who + ' bobs')
    assert.ok(scenes.some(s => s.particles.some(m => m.who === who)), who + ' has motes')
    // Motes stay clear of the speech bubble above the head, the name under the desk and the badge.
    const a = scenes[0].actors[who], top = Math.round(a.y) - 15
    for (const s of scenes) {
      for (const m of s.particles) {
        assert.ok(m.y >= top - 6 && m.y <= top + 20, who + ': a mote at ' + (m.y - top))
        assert.ok(m.x >= Math.round(a.x) - 20 && m.x <= Math.round(a.x) + 60)
      }
    }
  }
  const kinds = who => new Set(at(everyone({ [who]: working(tool('Edit', 'a.md')) })).flatMap(s => s.particles.map(m => m.kind)))
  assert.deepEqual([...kinds('composer')], ['note'])
  assert.deepEqual([...kinds('artist')], ['blob'])
  assert.deepEqual([...kinds('deep-researcher')], ['star'])
  assert.deepEqual([...kinds('researcher')], ['page'])
  assert.deepEqual([...kinds('writer')], ['fleck'])
  assert.deepEqual([...kinds('builder')], ['star'])

  // No tool in flight: hands still, dots that come and go.
  const thinking = at(everyone({ writer: working() }))
  for (const s of thinking) {
    assert.equal(s.actors.writer.phase, 'thinking')
    assert.equal(s.actors.writer.thought.kind, 'think')
    assert.equal(s.actors.writer.tweak.frame, 0)
    assert.deepEqual(s.particles, [])
  }
  assert.deepEqual([...new Set(thinking.map(s => s.actors.writer.thought.step))].sort(), [0, 1, 2, 3])
  // Codex reports no tools: its code scrolls whenever it works.
  const codex = at(everyone({ codex: working() }))
  assert.ok(codex.every(s => s.actors.codex.phase === 'thinking' && s.actors.codex.thought.kind === 'think'))
  assert.ok(codex.some(s => s.particles.some(m => m.kind === 'glyph' && m.who === 'codex')))

  // Waiting: no tool, and a run this one handed on (a handoff effect names it) is still open.
  const handoff = { id: 9, at: 99000, t: 'handoff', from: 'researcher', to: 'deep-researcher', runId: 'child', slot: 0 }
  const both = fields => everyone({
    researcher: working(fields), 'deep-researcher': working(tool('WebFetch', 'x.org'), { runs: [{ id: 'child' }] })
  }, { effects: [handoff] })
  const waiting = at(both())
  for (const s of waiting) {
    assert.equal(s.actors.researcher.phase, 'waiting')
    assert.equal(s.actors.researcher.thought.kind, 'wait')
    assert.equal(s.actors['deep-researcher'].phase, 'tool')
    assert.deepEqual(s.parents, { child: 'researcher' })
  }
  assert.deepEqual([...new Set(waiting.map(s => s.actors.researcher.thought.step))].sort(), [0, 1, 2])
  assert.ok(at(both(tool('Read', 'b.md'))).every(s => s.actors.researcher.phase === 'tool'))
  // The effect leaves the ring: the scene remembers while the run is open, and forgets after.
  let scene = waiting.at(-1)
  const forgotten = everyone({ researcher: working(), 'deep-researcher': working(tool('WebFetch', 'x.org'), { runs: [{ id: 'child' }] }) })
  for (let i = 0; i < 20; i++) scene = advance(scene, forgotten, [], 50, false)
  assert.equal(scene.actors.researcher.phase, 'waiting')
  for (let i = 0; i < 20; i++) scene = advance(scene, everyone({ researcher: working() }), [], 50, false)
  assert.equal(scene.actors.researcher.phase, 'thinking')
  assert.deepEqual(scene.parents, {})
  // A child that is a visitor counts too; one Kasey handed over does not.
  const visitor = everyone({ researcher: working() }, {
    visitors: [{ runId: 'v', slot: 0, label: 'Explore', state: 'working', tool: null }],
    effects: [{ id: 3, at: 99000, t: 'handoff', from: 'researcher', to: 'visitor', runId: 'v', slot: 0 },
              { id: 4, at: 99000, t: 'handoff', from: 'kasey', to: 'researcher', runId: 'run', slot: 0 }]
  })
  const seen = at(visitor).at(-1)
  assert.equal(seen.actors.researcher.phase, 'waiting')
  assert.deepEqual(seen.parents, { v: 'researcher' })

  // Not at the desk yet, lost, or idle: no phase and nothing drawn for one.
  const walking = advance(advance(null, everyone(), [], 0, false), everyone({ artist: working(tool('Read', 'a')) }), [], 50, false)
  assert.deepEqual([walking.actors.artist.where, walking.actors.artist.phase, walking.actors.artist.thought], ['toDesk', null, null])
  const lost = at(everyone({ artist: { status: 'lost', count: 1, bubble: { tool: null, detail: '', text: 'lost track' } } })).at(-1)
  assert.deepEqual([lost.actors.artist.phase, lost.actors.artist.thought, lost.actors.artist.tweak], [null, null, null])
  assert.equal(lost.particles.length, 0)
})

test('a tool that finishes gives one small sparkle; a finished run gives confetti in its colour', () => {
  const edit = everyone({ builder: working(tool('Edit', 'a.js')) }), read = everyone({ builder: working(tool('Read', 'b.js')) })
  let scene = play(edit, 5000, 6000).at(-1)
  const after = []
  for (let i = 0; i < 80; i++) after.push(scene = advance(scene, everyone({ builder: working() }), [], 50, false))
  const lit = after.filter(s => s.particles.length)
  assert.ok(lit.length >= 10 && lit.length <= 13, 'about ' + anim.AHA_MS + ' ms: ' + lit.length)
  assert.equal(after.indexOf(lit[0]), 0, 'as the tool ends')
  for (const s of lit) assert.equal(s.particles.length, 1)
  // Tools changing hands quickly do not make it flicker: the sparkle rests between.
  const times = new Set()
  scene = play(edit, 5000, 6000).at(-1)
  for (let i = 0; i < 120; i++) {
    scene = advance(scene, Math.floor(i / 6) % 2 ? edit : read, [], 50, false)
    if (scene.crew.builder.ahaAt != null) times.add(scene.crew.builder.ahaAt)
  }
  assert.ok(times.size >= 2 && times.size <= 3, times.size + ' sparkles in six seconds of quick tools')
  const sorted = [...times].sort((a, b) => a - b)
  sorted.slice(1).forEach((t, i) => assert.ok(t - sorted[i] >= anim.AHA_REST_MS))

  // Done: confetti with the celebration, then none.
  const done = { id: 5, at: 100000, t: 'done', actor: 'builder', runId: 'run', ok: true }
  scene = play(edit, 5000, 6000).at(-1)
  scene = advance(scene, everyone(), [done], 0, false)
  const party = [scene]
  for (let i = 0; i < 60; i++) party.push(scene = advance(scene, everyone(), [], 50, false))
  const cheering = party.filter(s => s.actors.builder.pose === 'celebrate')
  assert.ok(cheering.length >= 29)
  assert.ok(cheering.filter(s => s.particles.some(m => m.kind === 'confetti' && m.who === 'builder')).length >= 20, 'confetti through the hop')
  assert.ok(Math.max(...cheering.map(s => s.particles.length)) >= 10)
  assert.ok(party.filter(s => s.actors.builder.pose !== 'celebrate').every(s => !s.particles.some(m => m.kind === 'confetti')))
  // A failure has its puff, as before, and no confetti.
  scene = play(edit, 5000, 6000).at(-1)
  scene = advance(scene, everyone(), [Object.assign({}, done, { ok: false })], 0, false)
  for (let i = 0; i < 30; i++) {
    scene = advance(scene, everyone(), [], 50, false)
    assert.ok(!scene.particles.some(m => m.kind === 'confetti'))
  }
})

test('the particle cap holds with the whole room working and finishing at once', () => {
  assert.equal(MAX_PARTICLES, 60)
  const visitors = [0, 1, 2, 3].map(slot => ({ runId: 'v' + slot, slot, label: 'Explore', state: 'working', tool: { name: 'Read', short: 'Read a.md' } }))
  const fields = Object.fromEntries(crew.map(key => [key, working(tool('Edit', 'a.md'))]))
  const busy = everyone(fields, { visitors })
  const enter = visitors.map((v, i) => ({ id: 10 + i, at: 100000, t: 'enter', runId: v.runId, slot: v.slot, label: v.label }))
  let scene = advance(advance(null, busy, [], 0, false, withDog), busy, enter, 0, false, withDog)
  let most = 0, uncapped = 0
  const step = (snap, effects = []) => {
    scene = advance(scene, snap, effects, 50, false, withDog)
    most = Math.max(most, scene.particles.length)
    assert.ok(scene.particles.length <= MAX_PARTICLES, scene.particles.length + ' at ' + scene.t)
  }
  for (let i = 0; i < 400; i++) step(busy)
  assert.ok(scene.visitors.some(v => v.phase === 'tool'), 'the visitors are working too')
  assert.ok(most > 20, 'the room is lively: ' + most)
  const done = [...crew.map((key, i) => ({ id: 20 + i, at: 100000, t: 'done', actor: key, runId: 'run', ok: true })),
                ...visitors.map((v, i) => ({ id: 40 + i, at: 100000, t: 'done', actor: 'visitor', runId: v.runId, ok: true }))]
  step(busy, done)
  for (let i = 0; i < 40; i++) {
    step(busy)
    uncapped = Math.max(uncapped, Object.keys(scene.cheer).length * 14)
  }
  assert.ok(uncapped > MAX_PARTICLES, 'more was asked for than the cap allows')
  assert.equal(most, MAX_PARTICLES, 'and the cap was reached, not passed')
  // Nothing is carried over: each scene's motes are that moment's alone.
  for (let i = 0; i < 100; i++) step(everyone())
  assert.ok(scene.particles.length < 20)
})

test('reduced motion and a calm room: no gag, no particles, nothing cycling', () => {
  const visitors = [{ runId: 'v0', slot: 0, label: 'Explore', state: 'working', tool: { name: 'Read', short: 'Read a.md' } }]
  const handoff = { id: 9, at: 99000, t: 'handoff', from: 'researcher', to: 'visitor', runId: 'v0', slot: 0 }
  const busy = everyone({
    writer: working(tool('Edit', 'a.md')), researcher: working(), codex: working(),
    artist: { status: 'lost', count: 1, bubble: { tool: null, detail: '', text: 'lost track' } }
  }, { visitors, effects: [handoff] })
  const done = { id: 5, at: 100000, t: 'done', actor: 'writer', runId: 'run', ok: true }
  for (const options of [{ reduced: true }, { calm: true }, { reduced: true, calm: true }]) {
    const { reduced = false, calm = false } = options
    let scene = advance(null, busy, [], 0, reduced, withDog, calm)
    for (let t = 0; t < 120000; t += 50) {
      const snap = t < 40000 ? busy : everyone()
      scene = advance(scene, snap, t === 40000 ? [done] : [], 50, reduced, withDog, calm)
      still(scene)
      if (t < 40000 && scene.actors.researcher.pose === 'sit') assert.equal(scene.actors.researcher.bubble.text, 'thinking', 'the plain bubble, as before')
    }
    assert.ok(scene.t >= 120000)
  }
  // The same two minutes with whimsy on are not still, so the check above means something.
  let lively = advance(null, busy, [], 0, false, withDog), moved = 0
  for (let t = 0; t < 120000; t += 50) {
    lively = advance(lively, t < 40000 ? busy : everyone(), t === 40000 ? [done] : [], 50, false, withDog)
    if (lively.particles.length || gagsIn(lively)) moved++
  }
  assert.ok(moved > 200)
  // Calm changes nothing else: walking, handoffs and the celebration are what they were.
  let a = null, b = null
  for (let t = 0; t < 60000; t += 50) {
    const snap = t < 20000 ? everyone() : t < 40000 ? busy : everyone()
    const effects = t === 40000 ? [done] : []
    a = advance(a, snap, effects, 50, false, withDog, false)
    b = advance(b, snap, effects, 50, false, withDog, true)
    assert.deepEqual(plain(a), plain(b), 'at ' + t)
    assert.deepEqual(a.sounds, b.sounds)
  }
  // Switching to calm in the middle of everything stops it at once, and it comes back after.
  a = advance(a, busy, [], 50, false, withDog, true)
  still(a)
  a = advance(a, busy, [], 5000, false, withDog, false)
  assert.ok(a.actors.writer.phase === 'tool' && a.particles.length > 0)

  // The URL switch, and that the page uses it.
  for (const yes of ['?calm=1', '?demo=1&calm=1', '?calm=1&procedural=1', 'calm=1']) assert.equal(calmRoom(yes), true, yes)
  for (const no of ['', '?', '?calm=0', '?calm=true', '?calm', '?calm=', '?demo=1', '?becalm=1', '?calm=11', null, undefined, 7]) assert.equal(calmRoom(no), false, String(no))
  const source = fs.readFileSync(path.join(__dirname, '../public/game.js'), 'utf8')
  assert.match(source, /const calm = calmRoom\(location\.search\)/)
  assert.match(source, /advance\(scene, snapshot, effects, dt, motion\.matches, assets, calm\)/)
  assert.match(source, /\?calm=1/, 'the switch is documented where it is read')
  assert.doesNotMatch(source.slice(source.indexOf('// ---- Whimsy ----')), /Math\.random/, 'nothing random when drawing')
  const model = fs.readFileSync(path.join(__dirname, '../public/anim.js'), 'utf8')
  assert.doesNotMatch(model, /Math\.random|Date\.now|performance\.now/, 'the model takes its time from the scene')
})

test('nothing flashes faster than three times a second', () => {
  // On-and-off things, watched over every second of a long stretch: how often each comes on.
  const channels = new Map()
  const watch = (name, on, t) => {
    const c = channels.get(name) ?? { on: false, rises: [] }
    if (on && !c.on) c.rises.push(t)
    c.on = Boolean(on)
    channels.set(name, c)
  }
  const visitors = [{ runId: 'v0', slot: 0, label: 'Explore', state: 'working', tool: null }]
  const busy = everyone(Object.fromEntries(crew.map((key, i) => [key, working(i % 2 ? tool('Edit', 'a.md') : null)])), { visitors })
  let scene = null
  for (let t = 0; t < 420000; t += 50) {
    scene = advance(scene, t < 360000 ? everyone() : busy, [], 50, false, withDog)
    watch('cat ear', scene.pets.cat.ear, t)
    watch('dog wag', scene.pets.dog.wag, t)
    for (const [who, a] of [['kasey', scene.kasey], ...Object.entries(scene.actors)]) {
      watch(who + ' squashed', a.tweak?.squash < 0, t)
      watch(who + ' stretched', a.tweak?.squash > 0, t)
      watch(who + ' lifted', a.tweak?.lift > 0, t)
      watch(who + ' dots', a.thought && a.thought.step === 0, t)
      for (const kind of ['tap', 'light', 'signal', 'bang', 'baton']) watch(who + ' ' + kind, scene.particles.some(m => m.who === who && m.kind === kind), t)
    }
  }
  assert.ok(channels.get('cat ear').rises.length > 0 && channels.get('dog wag').rises.length > 0)
  assert.ok([...channels.keys()].some(name => name.endsWith('squashed') && channels.get(name).rises.length > 50), 'the typing bob was watched')
  for (const [name, { rises }] of channels) {
    rises.forEach((t, i) => {
      const within = rises.slice(i).filter(other => other < t + 1000).length
      assert.ok(within <= 3, name + ' came on ' + within + ' times in the second from ' + t)
    })
  }
})

test('Khione blinks for 450 ms every eight seconds unless motion is reduced or the room is calm', () => {
  const { catBlink } = anim
  const calm = calmRoom('?calm=1')
  function blinks() {
    const intervals = []
    let start = null
    for (let t = 0; t <= 24000; t++) {
      if (catBlink(t, false, false)) {
        if (start === null) start = t
        assert.equal(catBlink(t, true, false), false)
        assert.equal(catBlink(t, false, calm), false)
      } else if (start !== null) {
        intervals.push([start, t - start])
        start = null
      }
    }
    return intervals
  }
  const first = blinks()
  assert.deepEqual(first, [[7550, 450], [15550, 450], [23550, 450]])
  assert.deepEqual(blinks(), first)
})
