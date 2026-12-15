const test = require('node:test')
const assert = require('node:assert/strict')
const { anim, actor, snapshot, tile, run } = require('./helpers/client-scene')
const { effectsCursor, advance, layout } = anim

const names = scenes => scenes.flatMap(scene => scene.sounds.map(sound => sound.name))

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

test('paths go around desks, seats and furniture', () => {
  const seat = layout.stations.kasey.seat
  for (const key of Object.keys(layout.stations)) {
    const goal = anim.standTile(key)
    const path = anim.findPath(seat, goal)
    assert.deepEqual(path[0], seat)
    assert.deepEqual(path.at(-1), goal)
    assert.ok(!anim.isBlocked(...goal), key + ' has a free tile to stand on')
    path.slice(1).forEach((step, i) => {
      assert.ok(!anim.isBlocked(...step), key + ': ' + step + ' is free')
      assert.equal(Math.abs(step[0] - path[i][0]) + Math.abs(step[1] - path[i][1]), 1, 'one tile at a time')
    })
  }
  for (const slot of layout.hotdesk) assert.deepEqual(anim.findPath(layout.door, slot).at(-1), slot)
  assert.deepEqual(anim.anchor('desk:writer'), [8, 5])
  assert.deepEqual(anim.anchor('hotdesk:0'), [16, 5])
  assert.deepEqual(anim.anchor('seat:kasey'), [9, 8])
  assert.equal(anim.anchor('desk:__proto__'), null)
})

test('handoff: Kasey walks to the desk, gives the paper and walks back', () => {
  const snap = snapshot({ actors: [actor('writer', { status: 'handed', count: 1 })] })
  const effects = [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'kasey', to: 'writer' },
                   { id: 2, at: 0, t: 'footstep', who: 'kasey', cause: 1 }]
  const start = advance(null, snap, effects, 0, false)
  assert.deepEqual(tile(start.kasey), layout.stations.kasey.seat)
  assert.equal(start.actors.writer.status, 'idle', 'the writer keeps its pose until the paper arrives')
  assert.equal(start.actors.writer.paper, false)
  assert.deepEqual(names([start]), ['footstep'])

  const out = run(start, snap, scene => scene.kasey.job?.phase === 'give')
  const there = out.at(-1)
  assert.deepEqual(tile(there.kasey), [8, 5], 'she stands beside the writer')
  assert.equal(there.kasey.dir, 'left', 'facing the writer')
  assert.equal(there.kasey.pose, 'idle')
  assert.equal(there.papers.length, 1)
  assert.equal(there.actors.writer.status, 'idle')
  assert.ok(out.some(scene => scene.kasey.pose === 'walk'))
  for (const dir of ['left', 'up']) assert.ok(out.some(scene => scene.kasey.dir === dir), 'walk frames face ' + dir)
  for (const scene of out) {
    const [c, r] = tile(scene.kasey)
    assert.ok(!anim.isBlocked(Math.round(c), Math.round(r)) || (Math.round(c) === 9 && Math.round(r) === 8), 'never inside a desk')
  }
  assert.equal(names(out).filter(name => name === 'handoff').length, 1)

  const given = run(there, snap, scene => scene.kasey.job?.phase === 'back').at(-1)
  assert.equal(given.actors.writer.status, 'handed')
  assert.equal(given.actors.writer.pose, 'sit', 'the writer sits down to it')
  assert.equal(given.actors.writer.paper, true)

  const working = snapshot({ actors: [actor('writer', { status: 'working', count: 1, bubble: { tool: 'Read', detail: 'README.md', text: '' } })] })
  const back = run(given, working, scene => !scene.kasey.job)
  const home = back.at(-1)
  assert.deepEqual(tile(home.kasey), layout.stations.kasey.seat)
  assert.equal(home.kasey.dir, 'down')
  assert.equal(home.papers.length, 0)
  assert.deepEqual(home.actors.writer.bubble, { text: 'Read README.md', dim: false })
  assert.equal(home.actors.writer.pose, 'sit')

  // Footsteps: one per 250 ms at most, and none once she is home.
  let time = 0, lastStep = -Infinity
  for (const scene of [start, ...out, given, ...back]) {
    time = scene.t
    for (const sound of scene.sounds) {
      if (sound.name !== 'footstep') continue
      assert.ok(time - lastStep >= anim.STEP_MS, 'footsteps are at least 250 ms apart')
      lastStep = time
    }
  }
  assert.ok(names(back).includes('footstep'))
  assert.deepEqual(advance(home, working, [], 50, false).sounds, [])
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
  const snap = snapshot({ actors: [actor('writer', { status: 'handed', count: 1 })] })
  const effects = [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'kasey', to: 'writer' },
                   { id: 2, at: 0, t: 'done', runId: 'r0', actor: 'builder', ok: true }]
  let scene = advance(null, snap, effects, 50, true)
  assert.deepEqual(names([scene]), ['handoff', 'done'], 'sounds still play')
  for (let i = 0; i < 20; i++) {
    assert.deepEqual(tile(scene.kasey), layout.stations.kasey.seat)
    assert.equal(scene.kasey.pose, 'idle')
    assert.equal(scene.kasey.frame, 0)
    assert.equal(scene.papers.length, 0)
    assert.equal(scene.actors.writer.status, 'handed')
    assert.equal(scene.actors.writer.paper, true)
    assert.equal(scene.actors.writer.frame, 0)
    assert.equal(scene.bob, 0)
    scene = advance(scene, snap, [], 50, true)
  }
})

test('reduced motion switched on mid-walk ends the walk at once', () => {
  const snap = snapshot({ actors: [actor('composer', { status: 'handed', count: 1 })] })
  let scene = advance(null, snap, [{ id: 1, at: 0, t: 'handoff', runId: 'r1', from: 'kasey', to: 'composer' }], 0, false)
  for (let i = 0; i < 10; i++) scene = advance(scene, snap, [], 50, false)
  assert.equal(scene.kasey.pose, 'walk')
  assert.equal(scene.actors.composer.status, 'idle')
  scene = advance(scene, snap, [], 50, true)
  assert.deepEqual(tile(scene.kasey), layout.stations.kasey.seat)
  assert.equal(scene.kasey.job, null)
  assert.equal(scene.actors.composer.status, 'handed')
})

test('done: the agent hops for about 1.5 s, then idles; a failure puffs instead', () => {
  const idle = snapshot({ actors: [actor('writer'), actor('codex', { label: 'Codex' })] })
  let scene = advance(null, idle, [{ id: 1, at: 0, t: 'done', runId: 'r1', actor: 'writer', ok: true },
                                   { id: 2, at: 0, t: 'done', runId: 'r2', actor: 'codex', ok: false }], 0, false)
  assert.deepEqual(scene.sounds, [{ name: 'done', ok: true }, { name: 'done', ok: false }])
  assert.equal(scene.actors.writer.pose, 'celebrate')
  assert.equal(scene.actors.codex.pose, 'idle')
  assert.equal(scene.actors.codex.puff, 0)
  scene = advance(scene, idle, [], 800, false)
  assert.equal(scene.actors.writer.pose, 'celebrate')
  assert.ok(scene.actors.codex.puff > 0.8)
  scene = advance(scene, idle, [], 600, false)
  assert.equal(scene.actors.writer.pose, 'celebrate')
  assert.equal(scene.actors.codex.puff, null)
  scene = advance(scene, idle, [], 150, false)
  assert.equal(scene.actors.writer.pose, 'idle')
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

test('visitor: walks in from the door, works at the hot desk, walks out', () => {
  const visit = { runId: 'r9', slot: 0, label: 'Explore', project: 'p', title: 't', state: 'working', tool: { name: 'Grep', short: 'Grep', detail: 'drawSprite' }, alert: null }
  const here = snapshot({ visitors: [visit] })
  let scene = advance(null, here, [{ id: 1, at: 0, t: 'enter', runId: 'r9', slot: 0, label: 'Explore' }], 0, false)
  assert.equal(scene.visitors.length, 1)
  assert.deepEqual(tile(scene.visitors[0]), layout.door)
  const inward = run(scene, here, s => s.visitors[0].mode === 'stay')
  assert.ok(inward.some(s => s.visitors[0].pose === 'walk'))
  assert.ok(inward.length > 10, 'it takes a real walk')
  assert.ok(names(inward).includes('footstep'))
  scene = advance(inward.at(-1), here, [], 50, false)
  const seated = scene.visitors[0]
  assert.deepEqual(tile(seated), layout.hotdesk[0])
  assert.equal(seated.pose, 'sit')
  assert.equal(seated.label, 'Explore')
  assert.deepEqual(seated.bubble, { text: 'Grep drawSprite', dim: false })

  const gone = snapshot()
  scene = advance(scene, gone, [{ id: 2, at: 0, t: 'done', runId: 'r9', actor: 'visitor', ok: true },
                                { id: 3, at: 0, t: 'leave', runId: 'r9', slot: 0, label: 'Explore' }], 0, false)
  assert.equal(scene.visitors.length, 1, 'still drawn after it left the snapshot')
  assert.equal(scene.visitors[0].pose, 'celebrate')
  const outward = run(scene, gone, s => s.visitors.length === 0)
  const walking = outward.filter(s => s.visitors[0]?.pose === 'walk')
  assert.ok(walking.length > 10)
  assert.equal(walking.at(-1).visitors[0].dir, 'up', 'out through the door')
  assert.equal(walking[0].visitors[0].bubble, null)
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
  require('node:vm').runInNewContext(source.match(/function receive\(value\) \{[\s\S]*?\n\}/)[0],context)
  const next = snapshot({epoch:2})
  context.receive(next)
  assert.deepEqual(context.scene,advance(null,next,[],0))
})

test('each desk keeps one chair behind its occupant, including the table and hot desk', () => {
  const crew = Object.keys(layout.stations).filter(anim.isCrew)
  const empty = anim.initialScene()
  empty.kasey.pose = 'walk'
  empty.visitors.push({ slot: 1, pose: 'idle' })
  const busy = advance(null, snapshot({
    actors: crew.map(key => actor(key, { status: 'working', count: 2 })),
    visitors: [{ slot: 0, runId: 'guest' }, { slot: 1, runId: 'standing' }]
  }), [], 0, true)
  busy.kasey.pose = 'sit'

  const stations = Object.values(layout.stations)
  for (const scene of [empty, busy]) {
    const chairs = anim.chairPositions(scene)
    assert.equal(chairs.length, stations.length)
    for (const { seat: [c, row] } of stations) {
      const x = c * anim.TILE, y = row * anim.TILE
      const chair = chairs.find(p => p.x === x && p.y === y - (scene === busy ? 5 : 7))
      assert.ok(chair, `missing chair at ${c},${row}`)
      const person = anim.characterPosition(x, y, scene === busy ? 'sit' : 'idle')
      assert.ok(chair.z < person.z)
      if (scene === busy) assert.equal(chair.y - person.y, 10)
    }
  }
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
  const snap = { actors: [{ key: 'writer', status: 'working' }], visitors: [{ slot: 0, runId: 'v' }] }
  const effects = [{ t: 'handoff', from: 'kasey', to: 'builder', runId: 'r' }]
  let scene = advance(null, snap, effects, 0, false, assets)
  const seen = new Set()
  while (scene.kasey.path && scene.t < 3000) {
    const { frame, dir } = scene.kasey
    if (dir === 'left') {
      assert.equal(frame, Math.floor(scene.t / 110) % 6)
      seen.add(frame)
    } else assert.equal(frame, 0)
    assert.equal(scene.actors.writer.frame, Math.floor(scene.t / 170) % 4)
    assert.equal(scene.visitors[0].frame, Math.floor(scene.t / 170) % 3)
    scene = advance(scene, snap, [], 25, false, assets)
  }
  assert.equal(seen.size, 6)
})

test('optional floor decor leaves all seats, handoff points and visitor slots reachable', () => {
  const assets = { tiles: { frames: layout.optional } }
  for (const { base = [] } of Object.values(layout.optional)) {
    for (const tile of base) {
      assert.equal(anim.isBlocked(...tile), false)
      assert.equal(anim.isBlocked(...tile, assets), true)
    }
  }
  function check(from, to) {
    const path = anim.findPath(from, to, assets)
    assert.deepEqual(path[0], from)
    assert.deepEqual(path.at(-1), to)
    for (let i = 1; i < path.length; i++) {
      const [x, y] = path[i], [a, b] = path[i - 1]
      assert.equal(Math.abs(a - x) + Math.abs(b - y), 1)
      if (i < path.length - 1) assert.equal(anim.isBlocked(x, y, assets), false)
    }
  }
  for (const [id, station] of Object.entries(layout.stations)) {
    check(layout.door, station.seat)
    check(layout.stations.kasey.seat, anim.standTile(id))
  }
  for (const slot of layout.hotdesk) check(layout.door, slot)
})

test('scale 2 exposes the occupied chair beside and below the sit cell', () => {
  const scene = anim.initialScene()
  scene.actors.builder = { pose: 'sit' }
  const chair = anim.chairPositions(scene, 2)[0]
  const person = anim.characterPosition(32, 80, 'sit')
  assert.ok(chair.x < person.x && chair.y + 16 > person.y + 24)
  assert.ok(chair.z < person.z)
  assert.deepEqual(anim.chairPositions(scene, 2)[1], anim.chairPositions(scene)[1])
})
