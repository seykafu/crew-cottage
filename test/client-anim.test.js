const test = require('node:test')
const assert = require('node:assert/strict')
const { anim, actor, snapshot, tile, run } = require('./helpers/client-scene')
const { effectsCursor, advance, layout } = anim
const { table, stations } = layout

const names = scenes => scenes.flatMap(scene => scene.sounds.map(sound => sound.name))
const crew = Object.keys(table.sides)
const everyone = (fields = {}) => snapshot({ actors: crew.map(key => actor(key, fields[key])) })
// Every step of a path is one tile, and everything between its two ends is free floor.
function walkable(path, from, to, assets) {
  assert.deepEqual(path[0], from)
  assert.deepEqual(path.at(-1), to)
  path.slice(1).forEach((step, i) => {
    assert.equal(Math.abs(step[0] - path[i][0]) + Math.abs(step[1] - path[i][1]), 1, 'one tile at a time')
    if (i < path.length - 2) assert.equal(anim.isBlocked(...step, assets), false, step + ' is free')
  })
}
// Nobody jumps: between two 50 ms scenes a walker covers at most 50 ms of walking, plus the
// pixel or so of stepping up to the table's rim or back off it.
function smooth(scenes, where) {
  const most = anim.SPEED * 0.05 + 1.1
  scenes.slice(1).forEach((scene, i) => {
    const a = where(scenes[i]), b = where(scene)
    if (a && b) assert.ok(Math.hypot(b.x - a.x, b.y - a.y) <= most, 'moved ' + Math.hypot(b.x - a.x, b.y - a.y) + ' px in one step')
  })
}

test('effects cursor: the first snapshot plays nothing and remembers the newest id', () => {
  const first = effectsCursor(null, { epoch: 7, now: 5000, effects: [{ id: 3, at: 4900, t: 'done' }, { id: 5, at: 4950, t: 'done' }] })
  assert.deepEqual(first.play, [])
  assert.deepEqual(first.cursor, { epoch: 7, lastEffectId: 5 })
  const empty = effectsCursor(null, { epoch: 7, now: 5000, effects: [] })
  assert.deepEqual(empty, { cursor: { epoch: 7, lastEffectId: 0 }, play: [] })
})

test('effects cursor: later snapshots play only new effects, in id order', () => {
  const cursor = { epoch: 7, lastEffectId: 5 }
  const next = effectsCursor(cursor, { epoch: 7, now: 6000, effects: [
    { id: 8, at: 5900, t: 'done' }, { id: 5, at: 4950, t: 'done' }, { id: 6, at: 5800, t: 'handoff' }, { id: 7, at: 5850, t: 'footstep' }
  ] })
  assert.deepEqual(next.play.map(e => e.id), [6, 7, 8])
  assert.deepEqual(next.cursor, { epoch: 7, lastEffectId: 8 })
  assert.deepEqual(cursor, { epoch: 7, lastEffectId: 5 }, 'the old cursor is not changed')
  const again = effectsCursor(next.cursor, { epoch: 7, now: 6100, effects: [{ id: 8, at: 5900, t: 'done' }] })
  assert.deepEqual(again.play, [], 'a replayed ring plays nothing')
})

test('effects cursor: an epoch change resets and plays nothing', () => {
  const next = effectsCursor({ epoch: 7, lastEffectId: 40 }, { epoch: 9, now: 100, effects: [{ id: 2, at: 90, t: 'done' }] })
  assert.deepEqual(next, { cursor: { epoch: 9, lastEffectId: 2 }, play: [] })
  const after = effectsCursor(next.cursor, { epoch: 9, now: 200, effects: [{ id: 2, at: 90, t: 'done' }, { id: 3, at: 190, t: 'done' }] })
  assert.deepEqual(after.play.map(e => e.id), [3])
})

test('effects cursor: effects older than the TTL are skipped but still passed', () => {
  const cursor = { epoch: 1, lastEffectId: 0 }
  const now = 50000
  const next = effectsCursor(cursor, { epoch: 1, now, effects: [
    { id: 1, at: now - anim.EFFECT_TTL_MS - 1, t: 'done' }, { id: 2, at: now - anim.EFFECT_TTL_MS, t: 'done' }, { id: 3, at: now, t: 'done' }
  ] })
  assert.deepEqual(next.play.map(e => e.id), [2, 3])
  assert.equal(next.cursor.lastEffectId, 3)
  const stale = effectsCursor(cursor, { epoch: 1, now, effects: [{ id: 9, at: 0, t: 'done' }] })
  assert.deepEqual(stale, { cursor: { epoch: 1, lastEffectId: 9 }, play: [] })
})

test('effects cursor: malformed snapshots never throw or play', () => {
  for (const bad of [null, 'x', [], {}, { effects: 'no' }, { epoch: 1, effects: [null, 4, { id: 'a' }, { id: 3 }] }]) {
    const next = effectsCursor({ epoch: 1, lastEffectId: 0 }, bad)
    assert.deepEqual(next.play, [])
  }
  // A snapshot without a numeric `now` cannot prove an effect is fresh.
  const undated = effectsCursor({ epoch: 1, lastEffectId: 0 }, { epoch: 1, now: '2026-01-01', effects: [{ id: 1, at: 5, t: 'done' }] })
  assert.deepEqual(undated, { cursor: { epoch: 1, lastEffectId: 1 }, play: [] })
})

test('the meeting table: seven sides, one each, facing the middle; the eighth is the gate', () => {
  assert.deepEqual(crew.slice().sort(), ['artist', 'builder', 'codex', 'composer', 'deep-researcher', 'researcher', 'writer'])
  assert.equal(new Set(crew.map(key => table.sides[key].tile.join())).size, 7, 'no two share a place')
  const [hc, hr] = table.home
  for (const key of crew) {
    const { tile: [c, r], dir } = table.sides[key]
    // Far side faces down, near side up, the two ends face each other.
    const expected = r < hr - 1 ? 'down' : r > hr ? 'up' : c < hc ? 'right' : 'left'
    assert.equal(dir, expected, key + ' faces the middle')
    assert.ok(anim.isCrew(key))
  }
  for (const key of ['kasey', 'visitor', '__proto__', 'toString', 7]) assert.equal(anim.isCrew(key), false)
  // The gate is the side nearest the viewer: straight below the hole, and the only way out of it.
  assert.deepEqual(table.gateTile, [hc, hr + 1])
  assert.deepEqual(table.exit, [hc, hr + 2])
  assert.equal(anim.isBlocked(...table.home), false)
  assert.equal(anim.isBlocked(...table.gateTile), false)
  for (const [dc, dr] of [[-1, 0], [1, 0], [0, -1]]) assert.equal(anim.isBlocked(hc + dc, hr + dr), true, 'the rim is solid')
  for (const [dc] of [[-1], [1]]) assert.equal(anim.isBlocked(hc + dc, hr + 1), true, 'so are the gate posts')
  assert.equal(new Set(table.waiting.map(String)).size, anim.VISIBLE_SLOTS)
  for (const spot of table.waiting) {
    assert.equal(spot[1], table.exit[1], 'visitors wait in front of the gate')
    assert.notDeepEqual(spot, table.exit, 'but not in the gateway')
  }
})

test('every crew member has a real path from its side of the table to its desk and back', () => {
  for (const key of crew) {
    const side = table.sides[key].tile, seat = stations[key].seat
    const out = anim.findPath(side, seat), back = anim.findPath(seat, side)
    walkable(out, side, seat)
    walkable(back, seat, side)
    assert.ok(out.length > 2, key + ' has some way to go')
    for (const step of out.slice(1, -1)) {
      assert.notDeepEqual(step, table.home, 'never through the hole')
      assert.notDeepEqual(step, table.gateTile, 'never through the gate')
    }
  }
  assert.deepEqual(anim.anchor('table:writer'), table.sides.writer.tile)
  assert.deepEqual(anim.anchor('seat:writer'), stations.writer.seat)
  assert.deepEqual(anim.anchor('desk:writer'), [stations.writer.seat[0] + 1, stations.writer.seat[1]])
  assert.deepEqual(anim.anchor('hotdesk:0'), layout.hotdesk[0])
  assert.deepEqual(anim.anchor('wait:1'), table.waiting[1])
  assert.deepEqual(anim.anchor('home'), table.home)
  assert.equal(anim.anchor('desk:__proto__'), null)
  assert.equal(anim.anchor('table:kasey'), null)
})

test('Kasey leaves the hole by the gate to reach every desk, and comes back the same way', () => {
  for (const key of Object.keys(stations)) {
    const goal = anim.standTile(key)
    assert.ok(!anim.isBlocked(...goal), key + ' has a free tile to stand on')
    const out = anim.findPath(table.home, goal), back = anim.findPath(goal, table.home)
    walkable(out, table.home, goal)
    walkable(back, goal, table.home)
    assert.deepEqual(out.slice(0, 3), [table.home, table.gateTile, table.exit])
    assert.deepEqual(back.slice(-3), [table.exit, table.gateTile, table.home])
  }
  for (const slot of [0, 1, 2, 3]) {
    walkable(anim.findPath(layout.door, table.waiting[slot]), layout.door, table.waiting[slot])
    walkable(anim.findPath(table.waiting[slot], layout.hotdesk[slot]), table.waiting[slot], layout.hotdesk[slot])
    walkable(anim.findPath(layout.hotdesk[slot], layout.door), layout.hotdesk[slot], layout.door)
  }
  // Of the shortest ways a path takes the straight one: no staircase of turns.
  const path = anim.findPath(layout.door, table.waiting[1])
  const turns = path.slice(2).filter((step, i) => step[0] - path[i + 1][0] !== path[i + 1][0] - path[i][0]).length
  assert.ok(turns <= 2, turns + ' turns from the door to the gate')
})

test('handoff across the table: Kasey turns to that side, the paper flies, the agent walks to its desk', () => {
  const snap = everyone({ writer: { status: 'handed', count: 1 } })
  const effects = [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'kasey', to: 'writer' },
                   { id: 2, at: 0, t: 'footstep', who: 'kasey', cause: 1 }]
  const start = advance(null, snap, effects, 0, false)
  assert.deepEqual(tile(start.kasey), table.home)
  assert.equal(start.kasey.job.phase, 'give')
  assert.equal(start.kasey.job.across, true)
  assert.equal(start.kasey.dir, 'up', 'the writer stands at the far side')
  assert.equal(start.papers.length, 1)
  assert.equal(start.actors.writer.status, 'idle', 'the writer keeps its place until the paper arrives')
  assert.equal(start.actors.writer.where, 'table')
  assert.equal(start.actors.writer.dir, 'down')
  assert.deepEqual(names([start]).sort(), ['footstep', 'handoff'])

  const giving = run(start, snap, scene => scene.kasey.job === null)
  assert.ok(giving.length * 50 >= anim.GIVE_MS)
  assert.ok(giving.some(scene => scene.kasey.lean[1] < 0), 'he leans toward the far side')
  for (const scene of giving) {
    assert.deepEqual(tile(scene.kasey), table.home, 'he never leaves the hole')
    assert.equal(scene.gateOpen, false)
    assert.equal(scene.kasey.moving, false)
  }
  const given = giving.at(-1)
  assert.equal(given.kasey.dir, 'down')
  assert.deepEqual(given.kasey.lean, [0, 0])
  assert.equal(given.actors.writer.status, 'handed')
  assert.equal(given.actors.writer.where, 'toDesk')
  assert.equal(given.actors.writer.carrying, true, 'the paper goes with the writer')
  assert.equal(given.actors.writer.paper, false)
  assert.equal(given.actors.writer.bubble, null)

  const working = everyone({ writer: { status: 'working', count: 1, bubble: { tool: 'Read', detail: 'README.md', text: '' } } })
  const walking = run(given, working, scene => scene.actors.writer.where === 'desk')
  assert.ok(walking.length > 5, 'it takes a real walk')
  smooth([given, ...walking], scene => scene.actors.writer)
  for (const scene of walking.slice(0, -1)) {
    assert.equal(scene.actors.writer.pose, 'walk')
    assert.equal(scene.actors.writer.moving, true)
    assert.equal(scene.actors.writer.bubble, null, 'no tool bubble on the way')
    assert.equal(scene.actors.writer.badge, null)
  }
  assert.ok(names(walking).includes('footstep'))
  const seated = walking.at(-1)
  assert.deepEqual([seated.actors.writer.x / anim.TILE, seated.actors.writer.y / anim.TILE], stations.writer.seat)
  assert.equal(seated.actors.writer.pose, 'sit')
  assert.equal(seated.actors.writer.dir, 'down')
  assert.equal(seated.actors.writer.paper, true)
  assert.equal(seated.actors.writer.carrying, false)
  assert.deepEqual(seated.actors.writer.bubble, { text: 'Read README.md', dim: false })
  assert.equal(names([start, ...giving, ...walking]).filter(name => name === 'handoff').length, 1)
  // Nobody else moved.
  for (const key of crew.filter(key => key !== 'writer')) assert.equal(seated.actors[key].where, 'table')
  assert.deepEqual(advance(seated, working, [], 50, false).sounds, [])
})

test('across the table Kasey faces each side in turn', () => {
  const facing = { builder: 'up', writer: 'up', researcher: 'up', artist: 'left', 'deep-researcher': 'right', composer: 'down', codex: 'down' }
  for (const key of crew) {
    const snap = everyone({ [key]: { status: 'handed', count: 1 } })
    const scene = advance(null, snap, [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'kasey', to: key }], 50, false)
    assert.equal(scene.kasey.dir, facing[key], key)
    assert.equal(scene.kasey.job.across, true)
    const paper = scene.papers[0], side = table.sides[key]
    assert.ok(Math.abs(paper.x1 - side.tile[0] * anim.TILE) < 12 && Math.abs(paper.y1 - side.tile[1] * anim.TILE) < 12, 'the paper lands in their hands')
  }
})

test('handoff at a desk: Kasey walks out through the gate, gives the paper and walks back', () => {
  // The writer is already at work on one run when the second is handed over.
  const busy = ids => everyone({ writer: { status: 'working', count: ids.length, runs: ids.map(id => ({ id })) } })
  const snap = busy(['r0', 'r1'])
  let scene = advance(null, busy(['r0']), [], 50, false)
  assert.equal(scene.actors.writer.where, 'desk', 'first seen at work: already at the desk')
  const start = advance(scene, snap, [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'kasey', to: 'writer' }], 0, false)
  assert.equal(start.kasey.job.phase, 'out')
  assert.equal(start.actors.writer.badge, null, 'the second run is not shown yet')

  const out = run(start, snap, s => s.kasey.job?.phase === 'give')
  const there = out.at(-1)
  assert.deepEqual(tile(there.kasey), anim.standTile('writer'), 'he stands beside the writer')
  assert.equal(there.kasey.dir, 'left', 'facing the writer')
  assert.equal(there.kasey.moving, false)
  assert.equal(there.kasey.job.across, false)
  assert.equal(there.papers.length, 1)
  assert.ok(out.every(s => s === there || s.kasey.pose === 'walk'))
  smooth([start, ...out], s => s.kasey)
  // Out of the hole by the gate, and never inside the table or a desk.
  const tiles = [start, ...out].map(s => [Math.round(s.kasey.x / anim.TILE), Math.round(s.kasey.y / anim.TILE)])
  assert.ok(tiles.some(at => String(at) === String(table.gateTile)))
  assert.ok(tiles.some(at => String(at) === String(table.exit)))
  for (const at of tiles) assert.ok(!anim.isBlocked(...at), at + ' is floor')
  assert.equal(out[0].gateOpen, true, 'the flap is up as soon as he steps out')
  assert.ok(out.every(s => s.gateOpen))
  assert.equal(names(out).filter(name => name === 'handoff').length, 1)

  const given = run(there, snap, s => s.kasey.job?.phase === 'back').at(-1)
  assert.equal(given.actors.writer.badge, 'x2')
  assert.equal(given.actors.writer.helper, true)
  const back = run(given, snap, s => !s.kasey.job)
  const home = back.at(-1)
  assert.deepEqual(tile(home.kasey), table.home)
  assert.equal(home.kasey.dir, 'down')
  assert.equal(home.gateOpen, false, 'and down again behind him')
  assert.equal(home.papers.length, 0)
  smooth([given, ...back], s => s.kasey)

  // Footsteps: one per 250 ms at most, and none once he is home.
  let lastStep = -Infinity
  for (const s of [start, ...out, given, ...back]) {
    for (const sound of s.sounds) {
      if (sound.name !== 'footstep') continue
      assert.ok(s.t - lastStep >= anim.STEP_MS, 'footsteps are at least 250 ms apart')
      lastStep = s.t
    }
  }
  assert.ok(names(back).includes('footstep'))
  assert.deepEqual(advance(home, snap, [], 50, false).sounds, [])
})

test('Kasey waits in the hole for an agent on its way back, then hands over the table', () => {
  let scene = advance(null, everyone({ composer: { status: 'working', count: 1 } }), [], 50, false)
  const idle = everyone()
  scene = run(scene, idle, s => s.actors.composer.where === 'toTable').at(-1)
  const again = everyone({ composer: { status: 'handed', count: 1 } })
  scene = advance(scene, again, [{ id: 1, at: 0, t: 'handoff', runId: 'r2', from: 'kasey', to: 'composer' }], 50, false)
  assert.equal(scene.kasey.job.phase, 'wait')
  assert.equal(scene.kasey.dir, 'down', 'the composer stands at the near side')
  assert.equal(scene.actors.composer.where, 'toTable', 'the run is held, so the composer keeps coming')
  const waited = run(scene, again, s => s.kasey.job?.phase === 'give')
  assert.ok(waited.slice(0, -1).every(s => s.kasey.job.phase === 'wait' && !s.kasey.moving && s.papers.length === 0))
  assert.equal(waited.at(-1).actors.composer.where, 'table')
  assert.equal(waited.at(-1).kasey.job.across, true)
  const off = run(waited.at(-1), again, s => s.actors.composer.where === 'desk').at(-1)
  assert.equal(off.actors.composer.pose, 'sit')
  assert.equal(off.kasey.job, null)
})

test('a walk home is cut short only by work that needs a walk', () => {
  const two = everyone({ writer: { status: 'working', count: 1 }, codex: { status: 'working', count: 1 } })
  let scene = advance(null, two, [], 50, false)
  const more = everyone({ writer: { status: 'working', count: 2 }, codex: { status: 'working', count: 2 }, artist: { status: 'handed', count: 1 } })
  scene = advance(scene, more, [{ id: 1, at: 0, t: 'handoff', runId: 'a', from: 'kasey', to: 'writer' }], 0, false)
  scene = run(scene, more, s => s.kasey.job?.phase === 'back').at(-1)
  // On the way back: the artist is at the table, so that paper waits until he is home.
  scene = advance(scene, more, [{ id: 2, at: 0, t: 'handoff', runId: 'b', from: 'kasey', to: 'artist' }], 50, false)
  assert.equal(scene.kasey.job.phase, 'back')
  for (let i = 0; i < 6; i++) scene = advance(scene, more, [], 50, false)
  assert.equal(scene.kasey.job.phase, 'back')
  // Codex is at its desk, but the artist's paper is first in line.
  scene = advance(scene, more, [{ id: 3, at: 0, t: 'handoff', runId: 'c', from: 'kasey', to: 'codex' }], 50, false)
  const home = run(scene, more, s => s.kasey.job?.phase === 'give').at(-1)
  assert.deepEqual(tile(home.kasey), table.home)
  assert.equal(home.kasey.job.to, 'artist')
  assert.equal(home.kasey.dir, 'left')
  const next = run(home, more, s => s.kasey.job?.phase === 'out').at(-1)
  assert.equal(next.kasey.job.to, 'codex')
  const end = run(next, more, s => !s.kasey.job, { limit: 4000 }).at(-1)
  assert.deepEqual(tile(end.kasey), table.home)
  assert.deepEqual(end.pending, {})
  assert.equal(end.actors.codex.badge, 'x2')
  assert.equal(end.actors.artist.where, 'desk')
})

test('handoff from another agent: no walk, the paper just appears', () => {
  const snap = snapshot({ actors: [actor('builder', { status: 'working', count: 1 }), actor('writer', { status: 'handed', count: 1 })] })
  const scene = advance(null, snap, [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'builder', to: 'writer' }], 50, false)
  assert.equal(scene.kasey.job, null)
  assert.equal(scene.kasey.queue.length, 0)
  assert.equal(scene.actors.writer.status, 'handed')
  assert.equal(scene.actors.writer.paper, true)
  assert.deepEqual(names([scene]), ['handoff'])
})

test('reduced motion: the handoff applies at once and nobody walks', () => {
  const snap = everyone({ writer: { status: 'handed', count: 1 } })
  const effects = [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'kasey', to: 'writer' },
                   { id: 2, at: 0, t: 'done', runId: 'r0', actor: 'builder', ok: true }]
  let scene = advance(null, snap, effects, 50, true)
  assert.deepEqual(names([scene]), ['handoff', 'done'], 'sounds still play')
  for (let i = 0; i < 20; i++) {
    assert.deepEqual(tile(scene.kasey), table.home)
    assert.equal(scene.kasey.pose, 'idle')
    assert.equal(scene.kasey.frame, 0)
    assert.equal(scene.kasey.moving, false)
    assert.deepEqual(scene.kasey.lean, [0, 0])
    assert.equal(scene.gateOpen, false)
    assert.equal(scene.papers.length, 0)
    assert.equal(scene.actors.writer.status, 'handed')
    assert.equal(scene.actors.writer.where, 'desk')
    assert.equal(scene.actors.writer.pose, 'sit')
    assert.equal(scene.actors.writer.paper, true)
    assert.equal(scene.actors.writer.frame, 0)
    assert.equal(scene.actors.builder.pose, 'idle', 'no hop')
    assert.equal(scene.bob, 0)
    assert.deepEqual(i ? scene.sounds : [], [], 'and no footsteps')
    scene = advance(scene, snap, [], 50, true)
  }
})

test('reduced motion: everyone is placed at the table or the desk, never between', () => {
  const idle = everyone()
  const busy = everyone(Object.fromEntries(crew.map(key => [key, { status: 'working', count: 1 }])))
  const placed = (scene, where) => {
    for (const key of crew) {
      const a = scene.actors[key], side = table.sides[key]
      assert.equal(a.where, where)
      assert.equal(a.moving, false)
      if (where === 'desk') {
        assert.deepEqual([a.x / anim.TILE, a.y / anim.TILE], stations[key].seat)
        assert.equal(a.pose, 'sit')
        assert.equal(a.frame, 0)
      } else {
        assert.deepEqual([a.x, a.y], [side.tile[0] * anim.TILE + side.nudge[0], side.tile[1] * anim.TILE + side.nudge[1]])
        assert.equal(a.dir, side.dir)
        // A still frame: idle art faces the viewer, any other way borrows a standing walk frame.
        assert.equal(a.pose, side.dir === 'down' ? 'idle' : 'walk')
        assert.equal(a.frame, side.dir === 'down' ? 0 : anim.standFrame(null, key, side.dir))
      }
    }
    assert.deepEqual(scene.sounds, [])
  }
  let scene = advance(null, idle, [], 50, true)
  placed(scene, 'table')
  scene = advance(scene, busy, [], 50, true)
  placed(scene, 'desk')
  scene = advance(scene, busy, [], 50, true)
  placed(scene, 'desk')
  scene = advance(scene, idle, [{ id: 1, at: 0, t: 'done', runId: 'r', actor: 'writer', ok: true }], 50, true)
  assert.deepEqual(names([scene]), ['done'])
  scene.sounds = []
  placed(scene, 'table')
})

test('reduced motion switched on mid-walk ends every walk at once', () => {
  // Kasey is on his way to the composer's desk and the writer on the way to its own.
  const before = everyone({ composer: { status: 'working', count: 1 } })
  const snap = everyone({ composer: { status: 'working', count: 2 }, writer: { status: 'working', count: 1 } })
  let scene = advance(null, before, [], 50, false)
  scene = advance(scene, snap, [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'kasey', to: 'composer' }], 0, false)
  for (let i = 0; i < 10; i++) scene = advance(scene, snap, [], 50, false)
  assert.equal(scene.kasey.pose, 'walk')
  assert.equal(scene.gateOpen, true)
  assert.equal(scene.actors.composer.badge, null)
  assert.equal(scene.actors.writer.where, 'toDesk')
  scene = advance(scene, snap, [], 50, true)
  assert.deepEqual(tile(scene.kasey), table.home)
  assert.equal(scene.kasey.job, null)
  assert.equal(scene.kasey.moving, false)
  assert.equal(scene.gateOpen, false)
  assert.equal(scene.actors.composer.badge, 'x2')
  assert.equal(scene.actors.writer.where, 'desk')
  assert.equal(scene.actors.writer.pose, 'sit')
  assert.deepEqual(scene.sounds, [])
})

test('done: the agent hops at the desk for about 1.5 s, then walks back to its side of the table', () => {
  const working = everyone({ writer: { status: 'working', count: 1 }, codex: { status: 'working', count: 1 } })
  const idle = everyone()
  let scene = advance(null, working, [], 50, false)
  const seat = key => stations[key].seat.map(n => n * anim.TILE)
  scene = advance(scene, idle, [{ id: 1, at: 0, t: 'done', runId: 'r1', actor: 'writer', ok: true },
                                { id: 2, at: 0, t: 'done', runId: 'r2', actor: 'codex', ok: false }], 0, false)
  assert.deepEqual(scene.sounds, [{ name: 'done', ok: true }, { name: 'done', ok: false }])
  assert.equal(scene.actors.writer.pose, 'celebrate')
  assert.equal(scene.actors.writer.where, 'desk')
  assert.equal(scene.actors.writer.bubble, null)
  assert.equal(scene.actors.writer.paper, false)
  assert.equal(scene.actors.codex.pose, 'idle', 'a failure only puffs')
  assert.equal(scene.actors.codex.puff, 0)
  scene = advance(scene, idle, [], 800, false)
  assert.equal(scene.actors.writer.pose, 'celebrate')
  assert.deepEqual([scene.actors.writer.x, scene.actors.writer.y], seat('writer'), 'the hop is at the desk')
  assert.ok(scene.actors.codex.puff > 0.8)
  assert.deepEqual([scene.actors.codex.x, scene.actors.codex.y], seat('codex'))
  scene = advance(scene, idle, [], 600, false)
  assert.equal(scene.actors.writer.pose, 'celebrate')
  assert.equal(scene.actors.writer.where, 'desk')
  assert.equal(scene.actors.codex.puff, null)
  assert.equal(scene.actors.codex.where, 'toTable', 'the puff is over: Codex is off')
  scene = advance(scene, idle, [], 150, false)
  assert.equal(scene.actors.writer.pose, 'walk')
  assert.equal(scene.actors.writer.where, 'toTable')

  const back = run(scene, idle, s => s.actors.writer.where === 'table' && s.actors.codex.where === 'table')
  smooth([scene, ...back], s => s.actors.writer)
  smooth([scene, ...back], s => s.actors.codex)
  assert.ok(back.length > 5)
  assert.ok(names(back).includes('footstep'))
  // Standing at their sides again, facing the middle, stepped up to the rim.
  const end = run(back.at(-1), idle, s => s.t > back.at(-1).t + 300).at(-1)
  for (const key of ['writer', 'codex']) {
    const a = end.actors[key], side = table.sides[key]
    assert.deepEqual([a.x, a.y], [side.tile[0] * anim.TILE + side.nudge[0], side.tile[1] * anim.TILE + side.nudge[1]])
    assert.equal(a.dir, side.dir)
    assert.equal(a.moving, false)
    assert.equal(a.pose, side.dir === 'down' ? 'idle' : 'walk')
  }
  assert.deepEqual(end.sounds, [])
})

test('a run starts: the agent walks to its desk, sits, and shows its tool only there', () => {
  const tool = { tool: 'Edit', detail: 'game.js', text: '' }
  for (const key of crew) {
    const idle = everyone()
    const busy = everyone({ [key]: { status: 'working', count: 2, bubble: tool, alert: { kind: 'permission_prompt' } } })
    let scene = advance(null, idle, [], 50, false)
    assert.equal(scene.actors[key].where, 'table')
    // Started by somebody other than Kasey: no paper to wait for.
    scene = advance(scene, busy, [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'builder', to: key }], 50, false)
    assert.equal(scene.actors[key].where, 'toDesk')
    const walking = run(scene, busy, s => s.actors[key].where === 'desk')
    smooth([scene, ...walking], s => s.actors[key])
    for (const s of walking.slice(0, -1)) {
      const a = s.actors[key]
      assert.equal(a.pose, 'walk')
      assert.equal(a.status, 'working')
      assert.equal(a.carrying, true)
      assert.equal(a.bubble, null)
      assert.equal(a.badge, null)
      assert.equal(a.helper, false)
      assert.equal(a.alert, true, 'an alert shows wherever they are')
      const at = [Math.round((a.x - 1) / anim.TILE), Math.round((a.y - 2) / anim.TILE)]
      const ends = [String(table.sides[key].tile), String(stations[key].seat)]
      assert.ok(!anim.isBlocked(...at) || ends.includes(String(at)), 'on free floor at ' + at)
    }
    const a = walking.at(-1).actors[key]
    assert.deepEqual([a.x / anim.TILE, a.y / anim.TILE], stations[key].seat)
    assert.equal(a.pose, 'sit')
    assert.equal(a.dir, 'down')
    assert.deepEqual(a.bubble, { text: 'Edit game.js', dim: false })
    assert.equal(a.badge, 'x2')
    assert.equal(a.helper, true)
    assert.equal(a.paper, true)
    assert.equal(a.carrying, false)
  }
})

test('a new run while walking back: the agent turns round without a jump', () => {
  for (const key of crew) {
    const idle = everyone(), busy = everyone({ [key]: { status: 'working', count: 1 } })
    let scene = advance(null, busy, [], 50, false)
    assert.equal(scene.actors[key].where, 'desk')
    const leaving = run(scene, idle, s => s.actors[key].where === 'toTable' && s.t > 420)
    const turned = advance(leaving.at(-1), busy, [], 50, false)
    assert.equal(turned.actors[key].where, 'toDesk')
    assert.equal(turned.actors[key].pose, 'walk')
    const back = run(turned, busy, s => s.actors[key].where === 'desk')
    smooth([scene, ...leaving, turned, ...back], s => s.actors[key])
    assert.ok(back.length < leaving.length + 4, 'straight back, not round by the table')
    assert.equal(back.at(-1).actors[key].pose, 'sit')
    // And the other way: sent to work, then the run is gone before they sit down.
    const off = run(advance(null, idle, [], 50, false), busy, s => s.actors[key].where === 'toDesk' && s.t > 420)
    const home = run(off.at(-1), idle, s => s.actors[key].where === 'table')
    smooth([...off, ...home], s => s.actors[key])
    assert.ok(home.length < off.length + 4)
  }
})

test('lost and alert keep their look wherever the agent is', () => {
  const lost = { status: 'lost', count: 1, bubble: { tool: null, detail: '', text: 'lost track' }, alert: { kind: 'x' } }
  const atDesk = advance(null, everyone({ artist: lost }), [], 50, false).actors.artist
  assert.equal(atDesk.where, 'desk')
  assert.equal(atDesk.pose, 'sit')
  assert.equal(atDesk.frame, 0, 'frozen')
  assert.deepEqual(atDesk.bubble, { text: 'lost track', dim: true })
  assert.equal(atDesk.alert, true)
  const atTable = advance(null, everyone({ artist: { alert: { kind: 'x' } } }), [], 50, false).actors.artist
  assert.equal(atTable.where, 'table')
  assert.equal(atTable.alert, true)
  assert.equal(atTable.bubble, null)
})

test('each effect plays once, however often its snapshot arrives', () => {
  const effects = [{ id: 1, at: 99000, t: 'handoff', runId: 'r1', from: 'kasey', to: 'writer' },
                   { id: 2, at: 99000, t: 'footstep', who: 'kasey', cause: 1 },
                   { id: 3, at: 99500, t: 'alert', sid: 's' },
                   { id: 4, at: 99900, t: 'done', runId: 'r1', actor: 'writer', ok: true }]
  const actors = crew.map(key => actor(key))
  let cursor = effectsCursor(null, snapshot({ actors })).cursor
  let scene = advance(null, snapshot({ actors }), [], 50, false)
  const heard = []
  const receive = snap => {
    const step = effectsCursor(cursor, snap)
    cursor = step.cursor
    scene = advance(scene, snap, step.play, 0, false)
    heard.push(...scene.sounds.map(sound => sound.name))
    for (const s of run(scene, snap, s => !s.kasey.job && s.papers.length === 0 && Object.values(s.actors).every(a => !a.moving && a.pose !== 'celebrate'))) {
      heard.push(...s.sounds.map(sound => sound.name))
      scene = s
    }
  }
  receive(snapshot({ actors, effects: effects.slice(0, 2), seq: 2 }))
  receive(snapshot({ actors, effects: effects.slice(0, 2), seq: 3 }))
  receive(snapshot({ actors, effects, seq: 4 }))
  receive(snapshot({ actors, effects, seq: 5 }))
  receive(snapshot({ actors, effects: effects.slice(2), seq: 6 }))
  for (const name of ['handoff', 'alert', 'done']) assert.equal(heard.filter(n => n === name).length, 1, name + ' once')
  assert.ok(heard.includes('footstep'))
  assert.deepEqual(cursor, { epoch: 1, lastEffectId: 4 })
})

test('x2: two open runs show a badge and a helper', () => {
  const two = snapshot({ actors: [actor('researcher', { status: 'working', count: 2 }), actor('codex', { label: 'Astra + Sol', status: 'working', count: 3 })] })
  let scene = advance(null, two, [], 50, false)
  assert.equal(scene.actors.researcher.badge, 'x2')
  assert.equal(scene.actors.researcher.helper, true)
  assert.equal(scene.actors.codex.badge, 'x3')
  assert.equal(scene.actors.codex.label, 'Astra + Sol')
  assert.deepEqual(scene.actors.researcher.bubble, { text: 'thinking', dim: false })
  const one = snapshot({ actors: [actor('researcher', { status: 'working', count: 1 })] })
  scene = advance(scene, one, [], 50, false)
  assert.equal(scene.actors.researcher.badge, null)
  assert.equal(scene.actors.researcher.helper, false)

  // The second run counts only once Kasey has delivered its paper.
  scene = advance(scene, two, [{ id: 1, at: 0, t: 'handoff', runId: 'r2', from: 'kasey', to: 'researcher' }], 0, false)
  assert.equal(scene.actors.researcher.badge, null)
  assert.equal(scene.actors.researcher.status, 'working')
  scene = run(scene, two, s => s.kasey.job?.phase === 'back').at(-1)
  assert.equal(scene.actors.researcher.badge, 'x2')
})

test('more than three waiting handoffs: the oldest are skipped', () => {
  const keys = ['builder', 'writer', 'researcher', 'artist', 'composer']
  const snap = snapshot({ actors: keys.map(key => actor(key, { status: 'handed', count: 1 })) })
  const effects = keys.map((to, i) => ({ id: i + 1, at: 0, t: 'handoff', runId: 'r' + i, from: 'kasey', to }))
  const scene = advance(null, snap, effects, 50, false)
  assert.equal(scene.actors.builder.status, 'handed', 'skipped: the pose jumps to the snapshot')
  assert.equal(scene.actors.writer.status, 'handed')
  assert.equal(scene.kasey.job.to, 'researcher')
  assert.deepEqual(scene.kasey.queue.map(job => job.to), ['artist', 'composer'])
  const end = run(scene, snap, s => !s.kasey.job, { limit: 4000 }).at(-1)
  for (const key of keys) assert.equal(end.actors[key].status, 'handed')
  assert.deepEqual(end.pending, {})
})

test('bubbles: tool and detail cut to fit, lost track dimmed, Kasey lists projects', () => {
  assert.deepEqual(anim.bubbleLine({ tool: 'WebSearch', detail: 'http hooks in claude code', text: '' }, 'working'),
    { text: 'WebSearch http …', dim: false })
  assert.equal(Array.from(anim.bubbleLine({ tool: 'WebSearch', detail: 'http hooks in claude code' }, 'working').text).length, anim.BUBBLE_CHARS)
  assert.deepEqual(anim.bubbleLine({ tool: null, detail: '', text: 'lost track' }, 'lost'), { text: 'lost track', dim: true })
  assert.deepEqual(anim.bubbleLine(null, 'lost'), { text: 'lost track', dim: true })
  assert.equal(anim.bubbleLine(null, 'handed'), null)
  assert.deepEqual(anim.bubbleLine({ tool: 7, detail: {}, text: [] }, 'working'), { text: 'thinking', dim: false })

  const lost = advance(null, snapshot({ actors: [actor('artist', { status: 'lost', count: 1, bubble: { tool: null, detail: '', text: 'lost track' } })] }), [], 50, false)
  assert.equal(lost.actors.artist.bubble.dim, true)
  assert.equal(lost.actors.artist.pose, 'sit')
  assert.equal(lost.actors.artist.frame, 0)

  const session = (project, status, alert = null) => ({ sid: project + status, project, status, alert })
  const kasey = { status: 'alert', sessions: [session('cottage', 'idle'), session('cottage', 'busy'), session('a-very-long-project-name', 'idle'),
                                              session('three', 'idle', { kind: 'permission_prompt' }), session('four', 'busy'), session('five', 'busy')] }
  assert.deepEqual(anim.kaseyBubble(kasey), {
    lines: [{ text: 'cottage', dot: 'busy' }, { text: 'a-very-long…', dot: 'idle' }, { text: 'three', dot: 'alert' }], more: 2
  })
  assert.equal(anim.kaseyBubble({ sessions: [] }), null)
  const scene = advance(null, snapshot({ kasey }), [], 50, false)
  assert.equal(scene.kasey.alert, true)
  assert.equal(scene.kasey.bubble.more, 2)
  assert.equal(advance(null, snapshot(), [], 50, false).kasey.alert, false)
})

test('visitor: walks in to the gate, takes its work from Kasey, works at the hot desk, walks out', () => {
  const visit = { runId: 'r9', slot: 0, label: 'Explore', project: 'p', title: 't', state: 'working', tool: { name: 'Grep', short: 'Grep', detail: 'drawSprite' }, alert: null }
  const here = snapshot({ visitors: [visit] })
  let scene = advance(null, here, [{ id: 1, at: 0, t: 'enter', runId: 'r9', slot: 0, label: 'Explore' },
                                   { id: 2, at: 0, t: 'handoff', runId: 'r9', from: 'kasey', to: 'visitor', slot: 0 }], 0, false)
  assert.equal(scene.visitors.length, 1)
  assert.deepEqual(tile(scene.visitors[0]), layout.door)
  assert.equal(scene.kasey.job.phase, 'wait', 'Kasey waits in the hole')
  const inward = run(scene, here, s => s.visitors[0].mode === 'wait')
  assert.ok(inward.every(s => s === inward.at(-1) || s.visitors[0].pose === 'walk'))
  assert.ok(inward.length > 10, 'it takes a real walk')
  smooth([scene, ...inward], s => s.visitors[0])
  assert.ok(names(inward).includes('footstep'))
  const waiting = inward.at(-1)
  assert.deepEqual(tile(waiting.visitors[0]), table.waiting[0])
  assert.ok(inward.every(s => !s.kasey.moving && !s.gateOpen), 'he never leaves it')
  assert.equal(waiting.kasey.dir, 'down', 'facing the gate')

  const given = run(waiting, here, s => s.visitors[0].mode === 'go')
  assert.equal(given[0].visitors[0].dir, 'up', 'the visitor faces Kasey')
  assert.ok(given.some(s => s.papers.length === 1 && s.kasey.job.across))
  assert.ok(given.length * 50 >= anim.GIVE_MS)
  assert.equal(names([...inward, ...given]).filter(name => name === 'handoff').length, 1)
  const seatedAt = run(given.at(-1), here, s => s.visitors[0].mode === 'stay')
  smooth([given.at(-1), ...seatedAt], s => s.visitors[0])
  scene = advance(seatedAt.at(-1), here, [], 50, false)
  const seated = scene.visitors[0]
  assert.deepEqual(tile(seated), layout.hotdesk[0])
  assert.equal(seated.pose, 'sit')
  assert.equal(seated.label, 'Explore')
  assert.deepEqual(seated.bubble, { text: 'Grep drawSprite', dim: false })
  assert.equal(scene.kasey.job, null)

  const gone = snapshot()
  scene = advance(scene, gone, [{ id: 3, at: 0, t: 'done', runId: 'r9', actor: 'visitor', ok: true },
                                { id: 4, at: 0, t: 'leave', runId: 'r9', slot: 0, label: 'Explore' }], 0, false)
  assert.equal(scene.visitors.length, 1, 'still drawn after it left the snapshot')
  assert.equal(scene.visitors[0].pose, 'celebrate')
  const outward = run(scene, gone, s => s.visitors.length === 0)
  const walking = outward.filter(s => s.visitors[0]?.pose === 'walk')
  assert.ok(walking.length > 10)
  assert.equal(walking.at(-1).visitors[0].dir, 'up', 'out through the door')
  assert.equal(walking[0].visitors[0].bubble, null)
})

test('visitor: nobody to wait for means straight on to the hot desk; a paper for nobody is only heard', () => {
  const visit = { runId: 'v1', slot: 1, label: 'Plan', state: 'working', tool: null, alert: null }
  const here = snapshot({ visitors: [visit] })
  // Sent by another agent: no paper from Kasey to wait for.
  let scene = advance(null, here, [{ id: 1, at: 0, t: 'enter', runId: 'v1', slot: 1, label: 'Plan' }], 0, false)
  const way = run(scene, here, s => s.visitors[0].mode === 'stay')
  assert.ok(way.some(s => String(tile(s.visitors[0])) === String(table.waiting[1])), 'by way of the gate')
  assert.deepEqual(tile(way.at(-1).visitors[0]), layout.hotdesk[1])
  assert.ok(way.every(s => s.kasey.job === null))

  // Kasey's paper for a visitor already at the hot desk is carried there.
  scene = advance(way.at(-1), here, [{ id: 2, at: 0, t: 'handoff', runId: 'v1', from: 'kasey', to: 'visitor', slot: 1 }], 0, false)
  assert.equal(scene.kasey.job.phase, 'out')
  const there = run(scene, here, s => s.kasey.job?.phase === 'give').at(-1)
  assert.deepEqual(tile(there.kasey), layout.hotdeskStand)
  assert.equal(there.kasey.job.across, false)
  const home = run(there, here, s => !s.kasey.job).at(-1)
  assert.deepEqual(tile(home.kasey), table.home)

  // A paper for a visitor that never came in, or has left: heard once, and Kasey stays put.
  scene = advance(home, here, [{ id: 3, at: 0, t: 'handoff', runId: 'nobody', from: 'kasey', to: 'visitor', slot: 0 }], 50, false)
  assert.deepEqual(names([scene]), ['handoff'])
  assert.equal(scene.kasey.job, null)
  assert.equal(scene.kasey.queue.length, 0)
  assert.equal(scene.kasey.moving, false)
})

test('visitor: reduced motion appears and disappears; a snapshot alone is enough', () => {
  const visit = slot => ({ runId: 'v' + slot, slot, label: 'Plan', state: 'working', tool: null, alert: null })
  const here = snapshot({ visitors: [visit(0)] })
  let scene = advance(null, here, [{ id: 1, at: 0, t: 'enter', runId: 'v0', slot: 0, label: 'Plan' }], 50, true)
  assert.deepEqual(tile(scene.visitors[0]), layout.hotdesk[0])
  assert.equal(scene.visitors[0].mode, 'stay')
  scene = advance(scene, snapshot(), [{ id: 2, at: 0, t: 'leave', runId: 'v0', slot: 0, label: 'Plan' }], 50, true)
  assert.deepEqual(scene.visitors, [])

  // A page load mid-visit has no effects to play: slots 0 to 3 are drawn, the rest counted.
  const crowd = snapshot({ visitors: [0, 1, 2, 3, 4, 5].map(visit) })
  scene = advance(null, crowd, [], 50, false)
  assert.deepEqual(scene.visitors.map(v => tile(v)), layout.hotdesk)
  assert.deepEqual(scene.visitors.map(v => v.pose), ['sit', 'idle', 'idle', 'idle'])
  assert.equal(scene.extraVisitors, 2)
  // Dropped from the snapshot with no 'leave' effect (stale, or missed): gone without a walk.
  scene = advance(scene, snapshot({ visitors: [visit(1)] }), [], 50, false)
  assert.deepEqual(scene.visitors.map(v => v.runId), ['v1'])
})

test('advance is pure and shrugs off junk', () => {
  const snap = snapshot({ actors: [actor('writer', { status: 'handed', count: 1 })] })
  const effects = [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'kasey', to: 'writer' }]
  const before = advance(null, snap, effects, 100, false)
  const copy = JSON.parse(JSON.stringify(before))
  const after = advance(before, snap, [], 100, false)
  assert.deepEqual(before, copy)
  assert.notDeepEqual(after.kasey, before.kasey)
  assert.deepEqual(advance(before, snap, [], 100, false), after, 'same inputs, same scene')

  const junk = [null, 5, { t: 'handoff', from: 'kasey', to: '__proto__' }, { t: 'handoff', from: 'kasey', to: 'kasey' },
                { t: 'enter', runId: 'x', slot: 99 }, { t: 'enter', slot: 0 }, { t: 'leave', runId: 'nobody' },
                { t: 'done', actor: 'constructor', ok: true }, { t: 'mystery' }]
  for (const bad of [null, 'x', [], { actors: 'no', visitors: [null, 3, { runId: 5 }], kasey: 4 },
                     { actors: [null, { key: '__proto__' }, { key: 'toString', status: 'working' }, { key: 'writer', status: 'odd', count: 'x' }] }]) {
    const scene = advance(null, bad, junk, 50, false)
    assert.equal(scene.kasey.job, null)
    assert.deepEqual(scene.visitors, [])
    assert.deepEqual(Object.keys(scene.actors).filter(key => key !== 'writer'), [])
  }
})

test('fast handoff completion leaves another working writer visible', () => {
  const writers = ids => snapshot({actors:[actor('writer',{status:'working',count:ids.length,runs:ids.map(id=>({id}))})]})
  const start = advance(null,writers(['r1','r2']),[{t:'handoff',from:'kasey',to:'writer',runId:'r2'}],10)
  const scene = advance(start,writers(['r1']),[{t:'done',actor:'writer',runId:'r2',ok:true}],10)
  assert.equal(scene.actors.writer.status,'working')
})

test('epoch change discards walking scene, celebrations and queued effects', () => {
  const source = require('node:fs').readFileSync(require.resolve('../public/game.js'),'utf8')
  const handoff = {t:'handoff',from:'kasey',to:'writer',runId:'r1'}
  const context = {effectsCursor, cursor:{epoch:1,lastEffectId:1}, panel:null, queued:[handoff],
    scene:advance(null,snapshot(),[handoff,handoff,{t:'done',actor:'writer',ok:true}],50),
    tick() { context.scene = advance(context.scene,context.snapshot,context.queued,0) }}
  assert.ok(context.scene.kasey.job)
  require('node:vm').runInNewContext(source.match(/function receive\(value, first\) \{[\s\S]*?\n\}/)[0],context)
  const next = snapshot({epoch:2})
  context.receive(next)
  assert.deepEqual(context.scene,advance(null,next,[],0))
})

test('each desk keeps one chair behind its occupant, the hot desk included; Kasey has none', () => {
  const empty = anim.initialScene()
  empty.visitors.push({ slot: 1, pose: 'idle' })
  const busy = advance(null, snapshot({
    actors: crew.map(key => actor(key, { status: 'working', count: 2 })),
    visitors: [{ slot: 0, runId: 'guest' }, { slot: 1, runId: 'standing' }]
  }), [], 0, true)

  const desks = Object.values(stations)
  assert.equal(desks.length, 8)
  assert.equal(stations.kasey, undefined)
  for (const scene of [empty, busy]) {
    const chairs = anim.chairPositions(scene)
    assert.equal(chairs.length, desks.length)
    for (const { seat: [c, row] } of desks) {
      const x = c * anim.TILE, y = row * anim.TILE
      const chair = chairs.find(p => p.x === x && p.y === y - (scene === busy ? 5 : 7))
      assert.ok(chair, `missing chair at ${c},${row}`)
      const person = anim.characterPosition(x, y, scene === busy ? 'sit' : 'idle')
      assert.ok(chair.z < person.z)
      if (scene === busy) assert.equal(chair.y - person.y, 10)
    }
  }
  // An agent away at the table leaves an empty chair; one walking past is not sitting on it.
  const away = advance(null, everyone(), [], 50, false)
  assert.deepEqual(anim.chairPositions(away), anim.chairPositions(empty))
})

test('only sitting raises the sprite and leaves its floor depth unchanged', () => {
  for (const pose of ['idle', 'walk', 'celebrate', 'sit']) {
    assert.deepEqual(anim.characterPosition(32, 80, pose), { x: 32, y: pose === 'sit' ? 65 : 67, z: 91 })
  }
})

test('per-character and directional frame counts wrap throughout a walk', () => {
  const assets = { characters: {
    kasey: { animations: { walk_left: Array(6), walk_up: Array(1) } },
    writer: { animations: { sit: Array(4) } },
    visitor: { animations: { sit: Array(3) } }
  } }
  const snap = { actors: [{ key: 'writer', status: 'working' }, { key: 'builder', status: 'working', count: 2 }], visitors: [{ slot: 0, runId: 'v' }] }
  const effects = [{ t: 'handoff', from: 'kasey', to: 'builder', runId: 'r' }]
  let scene = advance(null, snap, effects, 0, false, assets)
  const seen = new Set(), ways = new Set()
  while (scene.kasey.job?.phase === 'out' && scene.t < 6000) {
    const { frame, dir } = scene.kasey
    ways.add(dir)
    if (dir === 'left') {
      assert.equal(frame, Math.floor(scene.t / 110) % 6)
      seen.add(frame)
    } else if (dir === 'up') assert.equal(frame, 0)
    else assert.equal(frame, Math.floor(scene.t / 110) % 4)
    assert.equal(scene.actors.writer.frame, Math.floor(scene.t / 170) % 4)
    assert.equal(scene.visitors[0].frame, Math.floor(scene.t / 170) % 3)
    scene = advance(scene, snap, [], 25, false, assets)
  }
  assert.equal(seen.size, 6)
  assert.deepEqual([...ways].sort(), ['down', 'left', 'up'])
  // Standing still and facing another way than the viewer: the walk frame with the feet together.
  assert.equal(scene.kasey.moving, false)
  assert.equal(scene.kasey.dir, 'left')
  assert.equal(scene.kasey.pose, 'walk')
  assert.equal(scene.kasey.frame, 2)
  assert.equal(anim.standFrame(assets, 'kasey', 'up'), 0, 'a single frame is all there is')
  assert.equal(anim.standFrame(null, 'kasey', 'up'), 2)
})

test('optional floor decor leaves every seat, table side, handoff point and visitor slot reachable', () => {
  const assets = { tiles: { frames: layout.optional } }
  const taken = new Set()
  for (const [name, { base = [] }] of Object.entries(layout.optional)) {
    for (const at of base) {
      assert.equal(anim.isBlocked(...at), false, name + ' stands on floor that is otherwise free')
      assert.equal(anim.isBlocked(...at, assets), true)
      assert.ok(!taken.has(String(at)), 'one thing to a tile')
      taken.add(String(at))
    }
  }
  assert.deepEqual(layout.optional.dog.base.length, 1)
  for (const key of crew) {
    walkable(anim.findPath(table.sides[key].tile, stations[key].seat, assets), table.sides[key].tile, stations[key].seat, assets)
    walkable(anim.findPath(stations[key].seat, table.sides[key].tile, assets), stations[key].seat, table.sides[key].tile, assets)
  }
  for (const id of Object.keys(stations)) {
    const stand = anim.standTile(id)
    assert.equal(anim.isBlocked(...stand, assets), false)
    const out = anim.findPath(table.home, stand, assets)
    walkable(out, table.home, stand, assets)
    assert.deepEqual(out[1], table.gateTile)
    walkable(anim.findPath(stand, table.home, assets), stand, table.home, assets)
  }
  layout.hotdesk.forEach((slot, i) => {
    walkable(anim.findPath(layout.door, table.waiting[i], assets), layout.door, table.waiting[i], assets)
    walkable(anim.findPath(table.waiting[i], slot, assets), table.waiting[i], slot, assets)
    walkable(anim.findPath(slot, layout.door, assets), slot, layout.door, assets)
  })
})

test('nothing in the room stands on anything else', () => {
  // Every fixed thing's floor tiles: desks and seats, the table, sides, waiting spots, decor.
  const claims = new Map()
  const claim = (at, what) => {
    assert.ok(at[0] >= 0 && at[0] < layout.cols && at[1] >= 3 && at[1] < layout.rows, what + ' is on the floor')
    assert.ok(!claims.has(String(at)), what + ' and ' + claims.get(String(at)) + ' share ' + at)
    claims.set(String(at), what)
  }
  for (const [id, { desk, seat }] of Object.entries(stations)) {
    for (const dc of [-1, 0, 1]) claim([desk[0] + dc, desk[1]], id + ' desk')
    claim(seat, id + ' seat')
    assert.deepEqual(seat, [desk[0], desk[1] + 1])
  }
  for (let r = table.tiles.rows[0]; r <= table.tiles.rows[1]; r++) {
    for (let c = table.tiles.cols[0]; c <= table.tiles.cols[1]; c++) {
      if (!Object.values(table.sides).some(side => String(side.tile) === c + ',' + r)) claim([c, r], 'table')
    }
  }
  for (const [key, side] of Object.entries(table.sides)) claim(side.tile, key + ' side')
  claim(table.exit, 'exit')
  table.waiting.forEach((at, i) => claim(at, 'waiting ' + i))
  layout.hotdesk.slice(1).forEach((at, i) => claim(at, 'standing visitor ' + i))
  claim(layout.hotdeskStand, 'hot desk handoff')
  layout.decor.forEach((at, i) => claim(at, 'decor ' + i))
  for (const [name, { base = [] }] of Object.entries(layout.optional)) base.forEach(at => claim(at, name))
  for (const id of Object.keys(stations).filter(anim.isCrew)) assert.ok(!claims.has(String(anim.standTile(id))), id + ' handoff point is free')
  // The table art covers its tiles and stays inside the room; the gate flap sits in its near rim.
  const { x, y, w, h, gate, split } = table
  assert.equal(x + w / 2, layout.width / 2, 'centred')
  assert.ok(x <= table.tiles.cols[0] * anim.TILE && x + w >= (table.tiles.cols[1] + 1) * anim.TILE)
  assert.ok(gate.x >= x && gate.x + gate.w <= x + w && gate.y >= y + split && gate.y + gate.h === y + h)
  assert.equal(gate.x + gate.w / 2, table.home[0] * anim.TILE + 8, 'the gate is in line with Kasey')
  // Lamps, plants and the cat sit on the tiles listed for them.
  for (const [px, py] of [...layout.plants, ...layout.lamps, [layout.cat.x, layout.cat.y]]) {
    assert.ok(layout.decor.some(at => at[0] === Math.floor(px / anim.TILE) && at[1] === Math.floor((py - 1) / anim.TILE)), 'decor at ' + px + ',' + py + ' has its tile')
  }
})

test('the room is sized in whole pixels when it fits and scaled to the width when it does not', () => {
  assert.equal(anim.WIDTH, layout.cols * anim.TILE)
  assert.equal(anim.HEIGHT, layout.rows * anim.TILE)
  assert.deepEqual(anim.roomSize(anim.WIDTH), { width: anim.WIDTH, height: anim.HEIGHT })
  assert.deepEqual(anim.roomSize(anim.WIDTH * 2 + 99), { width: anim.WIDTH * 2, height: anim.HEIGHT * 2 })
  assert.deepEqual(anim.roomSize(anim.WIDTH * 3), { width: anim.WIDTH * 3, height: anim.HEIGHT * 3 })
  // A wide but short window: no taller than fits, and never smaller than the room itself.
  assert.deepEqual(anim.roomSize(anim.WIDTH * 5, anim.HEIGHT * 2 + 50), { width: anim.WIDTH * 2, height: anim.HEIGHT * 2 })
  assert.deepEqual(anim.roomSize(anim.WIDTH * 2, anim.HEIGHT * 9), { width: anim.WIDTH * 2, height: anim.HEIGHT * 2 })
  assert.deepEqual(anim.roomSize(anim.WIDTH * 5, 100), { width: anim.WIDTH, height: anim.HEIGHT })
  assert.deepEqual(anim.roomSize(anim.WIDTH * 2, NaN), { width: anim.WIDTH * 2, height: anim.HEIGHT * 2 })
  const phone = anim.roomSize(375 - 36)
  assert.equal(phone.width, 339)
  assert.ok(Math.abs(phone.height / phone.width - anim.HEIGHT / anim.WIDTH) < 0.01)
  assert.deepEqual(anim.roomSize(20).width, 160)
  for (const junk of [NaN, undefined, null, 'x']) assert.deepEqual(anim.roomSize(junk), { width: anim.WIDTH, height: anim.HEIGHT })
})

test('scale 2 exposes the occupied chair beside and below the sit cell', () => {
  const scene = anim.initialScene()
  scene.actors.builder = { pose: 'sit' }
  const [c, r] = stations.builder.seat
  const chair = anim.chairPositions(scene, 2)[0]
  const person = anim.characterPosition(c * anim.TILE, r * anim.TILE, 'sit')
  assert.ok(chair.x < person.x && chair.y + 16 > person.y + 24)
  assert.ok(chair.z < person.z)
  assert.deepEqual(anim.chairPositions(scene, 2)[1], anim.chairPositions(scene)[1])
})
