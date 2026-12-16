const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { anim, actor, snapshot } = require('./helpers/client-scene')
const { validate, lookup, petIds, petPoses } = require('../public/assets')
const demo = require('../public/demo.js')
const { advance, layout, findPath, standTile, catTripAt, petBlocked, petMayRest, petPath,
  PET_MS, CAT_CYCLE_MS, CAT_AWAY_MS, DOG_REST_MS, TILE, COLS, ROWS } = anim

const crew = Object.keys(layout.table.sides)
const homes = { cat: layout.pets.cat.home, dog: layout.pets.dog.home }
const everyone = (fields = {}, more = {}) => snapshot(Object.assign({ actors: crew.map(key => actor(key, fields[key])) }, more))
const working = (fields = {}) => Object.assign({ status: 'working', count: 1, runs: [{ id: 'run' }],
  bubble: { tool: null, detail: '', text: 'thinking' } }, fields)
const withDog = { tiles: { frames: { dog: [0, 0, 48, 36] } } }
const tileOf = walker => walker.path ? walker.path[Math.min(walker.i, walker.path.length - 1)]
  : [Math.round(walker.x / TILE), Math.round(walker.y / TILE)]
const same = (a, b) => a[0] === b[0] && a[1] === b[1]
const pet = who => ({ t: 'pet', who })
const stroll = { t: 'stroll', who: 'cat', stay: 20000 }
const handoff = (to, id = 1) => ({ id, at: 100000, t: 'handoff', from: 'kasey', to, runId: 'r' + id })

// Plays `snap` (or what `snap(t)` gives) from `scene` in steps of `dt` up to scene time `until`,
// with the effects `effects(t)` gives at each step. `each(scene)` sees every step.
function play(scene, snap, until, { dt = 50, each, effects, reduced = false, calm = false, assets } = {}) {
  const at = typeof snap === 'function' ? snap : () => snap
  if (!scene) scene = advance(null, at(0), [], 0, reduced, assets, calm)
  while (scene.t < until) {
    scene = advance(scene, at(scene.t), effects ? effects(scene.t) : [], dt, reduced, assets, calm)
    if (each) each(scene)
  }
  return scene
}
// The same, until `done(scene)`.
function until(scene, snap, done, options = {}) {
  let found = null
  const limit = (scene ? scene.t : 0) + (options.limit ?? 120000)
  const each = s => {
    if (options.each) options.each(s)
    if (!found && done(s)) found = s
  }
  while (!found) {
    assert.ok(!scene || scene.t < limit, 'the scene never got there')
    scene = play(scene, snap, (scene ? scene.t : 0) + 50, { ...options, each })
  }
  return found
}

// Where nobody's pet should ever settle, worked out here from the floor plan alone: where
// people stand, and the floor a desk's name plate is written on.
const forbidden = new Set()
{
  const never = tile => forbidden.add(tile.join())
  const table = layout.table
  for (const tile of [table.home, table.gateTile, table.exit, layout.door, layout.hotdeskStand]) never(tile)
  for (const side of Object.values(table.sides)) never(side.tile)
  for (const tile of table.waiting.concat(layout.hotdesk)) never(tile)
  for (const [id, station] of Object.entries(layout.stations)) {
    const [c, r] = station.seat
    if (id !== 'visitor') never(standTile(id))
    for (let dc = -2; dc <= 2; dc++) for (const dr of [0, 1]) never([c + dc, r + dr])
  }
}
// The floor under the speech bubble of a desk that is in use.
function underBubble(scene, c, r) {
  for (const [id, station] of Object.entries(layout.stations)) {
    const live = id === 'visitor' ? scene.visitors.length > 0 : scene.actors[id] && scene.actors[id].where !== 'table'
    if (live && r === station.desk[1] - 1 && Math.abs(c - station.desk[0]) <= 2) return true
  }
  return false
}
// Is this pet settled (sitting or lying, not on the move) somewhere other than its own place?
function settled(who, p) {
  if (p.home || p.path) return false
  if (who === 'cat') return p.mode === 'stay' && !p.spot.perch
  return !same(tileOf(p), homes.dog) && (p.pose === 'sit' || p.pose === 'sleep')
}

// A busy room for as long as you like: the crew come and go from their desks, Kasey walks out
// to hand over at a desk every 70 seconds, and a visitor drops in every 200.
function busyRoom() {
  let scene = null
  const snap = t => {
    const s = Math.floor(t / 1000), fields = {}
    crew.forEach((key, i) => { if ((s + i * 37) % 240 < 150) fields[key] = working() })
    const here = s % 200 >= 60 && s % 200 < 130
    return everyone(fields, { now: 100000 + t,
      visitors: here ? [{ runId: 'v' + Math.floor(s / 200), slot: 0, label: 'Explore', state: 'working', tool: null }] : [] })
  }
  const effects = t => {
    const out = [], s = Math.floor(t / 1000), run = 'v' + Math.floor(s / 200)
    if (t % 70000 === 20000 && scene) {
      const sitting = crew.filter(key => scene.actors[key].pose === 'sit')
      if (sitting.length) out.push(handoff(sitting[s % sitting.length], t))
    }
    if (t % 200000 === 60000) out.push({ id: t + 1, at: 100000 + t, t: 'enter', runId: run, slot: 0, label: 'Explore' })
    if (t % 200000 === 130000) out.push({ id: t + 2, at: 100000 + t, t: 'leave', runId: run })
    return out
  }
  return { snap, effects, see: s => { scene = s } }
}

test('schedule: when Khione sets out is a matter of the scene time alone', () => {
  for (let k = 0; k < 400; k++) {
    const trip = catTripAt(k * CAT_CYCLE_MS + 1234)
    assert.deepEqual(trip, catTripAt(k * CAT_CYCLE_MS), 'one outing to a cycle')
    assert.deepEqual(trip, catTripAt((k + 1) * CAT_CYCLE_MS - 1))
    assert.equal(trip.k, k)
    // Two minutes into her five, give or take; home again well before the next.
    assert.ok(trip.start >= k * CAT_CYCLE_MS + 120000 && trip.start <= k * CAT_CYCLE_MS + 170000)
    assert.equal(trip.home, trip.start + CAT_AWAY_MS)
    assert.ok(trip.home + 60000 < catTripAt((k + 1) * CAT_CYCLE_MS).start, 'she is in well before she is due out again')
    assert.ok(trip.stops === 1 || trip.stops === 2)
    assert.equal(trip.stay.length, trip.stops)
    for (const ms of trip.stay) assert.ok(ms >= 45000 && ms <= 100000)
  }
  const starts = new Set(), stops = new Set()
  for (let k = 0; k < 400; k++) {
    starts.add(catTripAt(k * CAT_CYCLE_MS).start - k * CAT_CYCLE_MS)
    stops.add(catTripAt(k * CAT_CYCLE_MS).stops)
  }
  assert.ok(starts.size > 20, 'not on the dot')
  assert.deepEqual([...stops].sort(), [1, 2])
  for (const bad of [-1, NaN, Infinity, undefined, null, '7']) assert.equal(catTripAt(bad), null)

  // The same minutes played twice are the same minutes, and she is off at the planned second
  // however long the frames are.
  const first = catTripAt(0)
  const a = [], b = []
  play(null, everyone(), first.start + 20000, { dt: 100, each: s => a.push(JSON.stringify(s.roam)) })
  play(null, everyone(), first.start + 20000, { dt: 100, each: s => b.push(JSON.stringify(s.roam)) })
  assert.deepEqual(a, b)
  for (const dt of [16, 50, 250]) {
    let left = null
    play(null, everyone(), first.start + 2000, { dt, each: s => { if (left == null && !s.roam.cat.home) left = s.t } })
    assert.ok(left >= first.start && left < first.start + dt, 'left at ' + left + ' with ' + dt + ' ms frames')
  }
  // A tab that slept through the start does not send her out late.
  const late = advance(advance(null, everyone(), [], 0, false), everyone(), [], first.start + 60000, false)
  assert.equal(late.roam.cat.home, true)
  const model = fs.readFileSync(require.resolve('../public/anim.js'), 'utf8')
  assert.doesNotMatch(model, /Math\.random|Date\.now|performance\.now|new Date/)
})

test('Khione: out of her bed about a third of the time, one outing at a time, and the cat she was at home', () => {
  const still = advance(null, everyone(), [], 0, false).roam.cat
  let away = 0, steps = 0, outings = 0, was = true
  const kinds = new Set()
  play(null, everyone(), 3600000, { dt: 100, each: scene => {
    const cat = scene.roam.cat
    steps++
    assert.equal(cat.home, cat.mode === 'home')
    if (cat.home) {
      // In her bed she is where and what she always was: the bed's own tile, and its gags.
      assert.deepEqual([cat.x, cat.y, cat.ax, cat.ay, cat.z, cat.pose, cat.doing], [still.x, still.y, still.ax, still.ay, still.z, 'sit', 'home'])
      assert.equal(cat.frame, 0)
      assert.equal(cat.trip, null)
    } else {
      away++
      // Her gags are the bed's: none of them plays to an empty one.
      assert.deepEqual(scene.pets.cat, { ear: false, tall: false })
      assert.ok(!scene.particles.some(m => m.who === 'cat'))
      assert.ok(cat.trip && cat.spot)
      kinds.add(cat.spot.kind)
    }
    if (was && !cat.home) outings++
    was = cat.home
  } })
  assert.equal(outings, 12, 'once in each five minutes')
  assert.ok(away / steps > 0.15 && away / steps < 0.5, 'away ' + (away / steps).toFixed(2) + ' of the time')
  // With nobody working: under a window, on the rug by the table, on the hot desk.
  assert.deepEqual([...kinds].sort(), ['bed', 'hotdesk', 'rug', 'window'])
})

test('Khione goes to the desk of whoever has been working longest, and naps there', () => {
  const runs = (writer, builder) => everyone({
    writer: working({ runs: [{ id: 'w', startedAt: writer }, { id: 'w2', startedAt: 99000 }] }),
    builder: working({ runs: [{ id: 'b', startedAt: builder }] })
  })
  for (const [snap, who] of [[runs(40000, 70000), 'writer'], [runs(70000, 40000), 'builder']]) {
    let scene = play(null, snap, 10000)
    assert.equal(scene.actors[who].pose, 'sit')
    scene = advance(scene, snap, [stroll], 50, false)
    assert.equal(scene.roam.cat.home, false)
    assert.equal(scene.roam.cat.doing, 'walk')
    const seen = { up: false, asleep: false, zs: false }
    const there = until(scene, snap, s => s.roam.cat.mode === 'stay', { each: s => { seen.up = seen.up || s.roam.cat.mode === 'up' } })
    const cat = there.roam.cat
    assert.deepEqual([cat.doing, cat.on], ['desk', who])
    assert.ok(seen.up, 'she hops up')
    // On the desk top, at its left end: left of whoever sits there (their count is at their
    // right shoulder, and a helper sits lower, in front of the desk), and drawn in front of it.
    const { desk, seat } = layout.stations[who]
    assert.ok(cat.ax + 12 <= seat[0] * TILE && cat.ax - 7 >= (desk[0] - 1) * TILE - 6, 'x ' + cat.ax)
    assert.ok(cat.ay > desk[1] * TILE && cat.ay <= desk[1] * TILE + 14, 'y ' + cat.ay)
    assert.ok(cat.z > desk[1] * TILE + 24 && cat.z < seat[1] * TILE + 11, 'in front of the desk, behind whoever walks past below')
    const home = until(there, snap, s => s.roam.cat.home, { each: s => {
      const c = s.roam.cat
      if (c.mode === 'stay') assert.deepEqual([c.ax, c.ay, c.on], [cat.ax, cat.ay, who])
      seen.asleep = seen.asleep || (c.asleep && c.pose === 'sleep')
      seen.zs = seen.zs || s.particles.some(m => m.kind === 'z' && m.who === 'khione')
    } })
    assert.ok(seen.asleep && seen.zs, 'asleep on the desk')
    assert.ok(home.t - there.t >= 20000 && home.t - there.t < 40000)
  }

  // With no start times in the snapshot it is whoever the room has seen sitting longest.
  const later = t => everyone(t < 30000 ? { artist: working() } : { artist: working(), codex: working() })
  let scene = play(null, later, 60000)
  scene = advance(scene, later(scene.t), [stroll], 50, false)
  assert.equal(until(scene, later(scene.t), s => s.roam.cat.mode === 'stay').roam.cat.on, 'artist')

  // Nobody working: the cue sends her somewhere else, never on to an empty desk of the crew's.
  scene = advance(play(null, everyone(), 5000), everyone(), [stroll], 50, false)
  const spot = until(scene, everyone(), s => s.roam.cat.mode === 'stay').roam.cat
  assert.equal(spot.on, null)
  assert.ok(['window', 'rug', 'hotdesk'].includes(spot.doing))

  // On her own outings too: over an hour of a busy room she is on a desk most times, and each
  // time it is the desk of whoever had then been sitting longest.
  const room = busyRoom()
  let on = 0, elsewhere = 0, last = null, bound = null
  play(null, room.snap, 3600000, { dt: 100, effects: room.effects, each: s => {
    room.see(s)
    const cat = s.roam.cat
    // The moment she makes for a desk: nobody then at a desk has been sitting longer.
    const to = cat.mode === 'walk' && cat.spot.kind === 'desk' ? cat.spot.key : null
    if (to && to !== bound) {
      assert.equal(s.actors[to].pose, 'sit')
      assert.equal(s.roam.since[to], Math.min(...Object.values(s.roam.since)), 'to ' + to + ' at ' + s.t)
    }
    bound = to
    if (cat.mode === 'up' && last !== 'up' && cat.spot.kind === 'desk') on++
    if (cat.mode === 'stay' && last !== 'stay' && cat.spot.kind !== 'desk') elsewhere++
    last = cat.mode
  } })
  assert.ok(on >= 6, on + ' naps on a desk')
  assert.ok(elsewhere >= 2, 'and somewhere else now and then')
})

test('Oreo follows Kasey out through the gate, sits while he hands over, and comes home after him', () => {
  for (const assets of [undefined, withDog]) {
    const snap = everyone({ composer: working() })
    let scene = play(null, snap, 8000, { assets })
    assert.equal(scene.actors.composer.pose, 'sit')
    assert.deepEqual([scene.roam.dog.home, scene.roam.dog.pose, scene.roam.dog.doing], [true, 'sleep', 'home'])
    scene = advance(scene, snap, [handoff('composer')], 50, false, assets)
    const story = []
    const tell = (what, when) => { if (when && !story.includes(what)) story.push(what) }
    let far = 0, sat = null
    const home = until(scene, snap, s => story.includes('up') && s.roam.dog.home, { assets, each: s => {
      const dog = s.roam.dog, job = s.kasey.job, k = tileOf(s.kasey), d = tileOf(dog)
      const apart = Math.abs(k[0] - d[0]) + Math.abs(k[1] - d[1])
      tell('up', dog.mode === 'follow' && dog.doing === 'kasey')
      tell('trots after him', dog.mode === 'follow' && dog.pose === 'walk' && job?.phase === 'out' && !same(d, homes.dog))
      tell('sits while he hands over', dog.mode === 'follow' && job?.phase === 'give' && !dog.path && dog.pose === 'sit')
      tell('follows him back', dog.mode === 'follow' && job?.phase === 'back' && dog.pose === 'walk')
      tell('heads home', dog.mode === 'back' && !s.kasey.job)
      if (dog.mode === 'follow') {
        assert.ok(job, 'only while Kasey is out')
        assert.ok(apart >= 1, 'never under his feet')
        if (story.includes('trots after him')) far = Math.max(far, apart)
        // Behind him: he sets off after Kasey has, and is never nearer the desk than Kasey is.
        if (job.phase === 'out' && dog.path) {
          const goal = standTile('composer')
          const way = who => petPath('dog', who, goal).length
          assert.ok(way(d) >= way(k) || same(k, layout.table.home) || same(k, layout.table.gateTile), 'ahead of Kasey at ' + s.t)
        }
      }
      if (story.includes('sits while he hands over') && job?.phase === 'give' && !dog.path) sat = d.slice()
      if (dog.mode === 'home') assert.deepEqual(d, homes.dog)
    } })
    assert.deepEqual(story, ['up', 'trots after him', 'sits while he hands over', 'follows him back', 'heads home'])
    assert.ok(far <= 6, 'a tile or two behind, never left across the room: ' + far)
    const stand = standTile('composer')
    assert.ok(Math.abs(sat[0] - stand[0]) + Math.abs(sat[1] - stand[1]) <= 5, 'he sits near the desk')
    assert.ok(petMayRest(sat[0], sat[1]) && !forbidden.has(sat.join()))
    assert.deepEqual([home.roam.dog.pose, home.roam.dog.doing, home.roam.dog.x, home.roam.dog.y],
      ['sleep', 'home', homes.dog[0] * TILE, homes.dog[1] * TILE])

    // He has his rest before he goes again: a second walk straight after is Kasey's alone ...
    let again = advance(home, snap, [handoff('composer', 2)], 50, false, assets)
    again = until(again, snap, s => !s.kasey.job && s.kasey.queue.length === 0, { assets, each: s => assert.equal(s.roam.dog.home, true) })
    // ... and after it he is up for the next.
    again = play(again, snap, home.t + DOG_REST_MS + 1000, { assets })
    again = advance(again, snap, [handoff('composer', 3)], 50, false, assets)
    until(again, snap, s => s.roam.dog.doing === 'kasey', { assets })
  }
})

test('Oreo now and then meets a visitor at the door or a crew member on the way back, and is soon home', () => {
  const room = busyRoom()
  const met = { visitor: 0, crew: 0, kasey: 0 }
  let last = 'home', left = 0, longest = 0, outs = []
  play(null, room.snap, 3 * 3600000, { dt: 100, effects: room.effects, each: s => {
    room.see(s)
    const dog = s.roam.dog
    if (dog.doing !== last && dog.doing in met) met[dog.doing]++
    if (last === 'home' && !dog.home) {
      left = s.t
      outs.push(s.t)
    }
    if (last !== 'home' && dog.home) longest = Math.max(longest, s.t - left)
    if (dog.doing === 'visitor') assert.ok(s.visitors.some(v => 'visitor:' + v.runId === dog.lead))
    if (dog.doing === 'crew') assert.ok(crew.includes(dog.with))
    last = dog.doing
  } })
  // Three hours: 54 visitors and some 270 walks back to the table. He goes to a few of each.
  assert.ok(met.visitor >= 2 && met.visitor <= 27, met.visitor + ' visitors met')
  assert.ok(met.crew >= 5 && met.crew <= 90, met.crew + ' crew met')
  assert.ok(met.kasey >= 100, 'and with Kasey whenever he is rested')
  assert.ok(longest < 60000, 'never out for long: ' + longest)
  // Never out twice within his rest: at most one crossing of the room a minute or so.
  for (let i = 1; i < outs.length; i++) assert.ok(outs[i] - outs[i - 1] >= DOG_REST_MS, 'out again after ' + (outs[i] - outs[i - 1]))
})

test('pets keep to open floor and never settle where people stand or words are written', () => {
  // The fixed rule agrees with the floor plan, and leaves plenty of floor to sit on.
  let open = 0
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (forbidden.has(c + ',' + r)) assert.equal(petMayRest(c, r), false, 'may rest on ' + c + ',' + r)
      for (const who of ['cat', 'dog']) {
        // Shut to people is shut to pets, but for the place each lies on; so are the hole in
        // the table, its gate and the door.
        if (anim.isBlocked(c, r) && !same([c, r], homes[who])) assert.equal(petBlocked(who, c, r), true)
        if (anim.isBlocked(c, r, withDog) && !same([c, r], homes[who])) assert.equal(petBlocked(who, c, r, withDog), true)
      }
      if (!petBlocked('dog', c, r) && petMayRest(c, r)) open++
    }
  }
  for (const tile of [layout.table.home, layout.table.gateTile, layout.door]) {
    assert.equal(petBlocked('cat', ...tile), true)
    assert.equal(petBlocked('dog', ...tile), true)
  }
  assert.ok(open > 100)
  assert.equal(petMayRest(...homes.cat), false, "not on each other's places")
  assert.equal(petMayRest(...homes.dog), false)

  const room = busyRoom()
  const rests = { cat: new Set(), dog: new Set() }
  const idle = { cat: 0, dog: 0 }
  play(null, room.snap, 2 * 3600000, { dt: 100, effects: room.effects, each: s => {
    room.see(s)
    for (const who of ['cat', 'dog']) {
      const p = s.roam[who], [c, r] = tileOf(p)
      // On the floor, between tiles that are open to it, one step at a time.
      assert.ok(!petBlocked(who, c, r), who + ' on a shut tile ' + c + ',' + r + ' at ' + s.t)
      assert.ok(Math.abs(p.x - c * TILE) <= TILE && Math.abs(p.y - r * TILE) <= TILE)
      for (let i = 0; p.path && i < p.path.length; i++) {
        assert.ok(!petBlocked(who, ...p.path[i]), who + ' means to cross ' + p.path[i] + ' at ' + s.t)
        if (i) assert.equal(Math.abs(p.path[i][0] - p.path[i - 1][0]) + Math.abs(p.path[i][1] - p.path[i - 1][1]), 1)
      }
      if (settled(who, p)) {
        rests[who].add(c + ',' + r)
        assert.ok(petMayRest(c, r) && !forbidden.has(c + ',' + r), who + ' settled on ' + c + ',' + r + ' at ' + s.t)
        assert.ok(!underBubble(s, c, r), who + ' under a bubble at ' + c + ',' + r + ' at ' + s.t)
        assert.ok(r >= 3, 'the board is on the wall, the pets on the floor')
        for (const v of s.visitors) assert.ok(!same(tileOf(v), [c, r]))
      }
      // Standing about where it may not sit is a matter of a moment.
      const stuck = !p.home && !p.path && !same([c, r], homes[who]) && !(who === 'cat' && p.spot?.perch) && !petMayRest(c, r)
      idle[who] = stuck ? idle[who] + 100 : 0
      assert.ok(idle[who] <= 3000, who + ' stands on ' + c + ',' + r + ' at ' + s.t)
    }
    // A cat on a desk is not on a desk anyone else is at the wrong end of: hers is the left end.
    const cat = s.roam.cat
    if (cat.mode === 'stay' && cat.spot.perch) {
      const { seat } = layout.stations[cat.spot.key]
      assert.ok(cat.ax + 12 <= seat[0] * TILE)
      if (cat.spot.kind === 'hotdesk') assert.equal(s.visitors.length, 0, 'the hot desk is the visitors\' when they are in')
    }
  } })
  assert.ok(rests.cat.size >= 2 && rests.dog.size >= 5, 'they did settle here and there')
})

test("people's paths are unchanged by pets", () => {
  // The pets are no part of anybody's way: a path is the same with one lying across it.
  const before = JSON.stringify([findPath([12, 11], standTile('composer')), findPath(layout.door, layout.table.waiting[0]),
    findPath(layout.table.sides.artist.tile, layout.stations.artist.seat)])
  const room = busyRoom(), quiet = busyRoom()
  const people = s => JSON.stringify([
    [s.kasey.x, s.kasey.y, s.kasey.path, s.kasey.job?.phase],
    crew.map(key => [s.actors[key].x, s.actors[key].y, s.actors[key].where, s.actors[key].pose, s.crew[key].path]),
    s.visitors.map(v => [v.runId, v.x, v.y, v.mode, v.path])
  ])
  // The same busy quarter of an hour twice: once with the pets about and being petted, once in
  // a calm room, where they never leave their places.
  let a = null, b = null, crossed = 0, roamed = { cat: false, dog: false }
  for (let t = 0; t < 900000; t += 100) {
    const petting = t % 9000 === 0 ? [pet('cat'), pet('dog')] : []
    a = advance(a, room.snap(t), room.effects(t).concat(petting), t ? 100 : 0, false)
    b = advance(b, quiet.snap(t), quiet.effects(t), t ? 100 : 0, false, undefined, true)
    room.see(a)
    quiet.see(b)
    assert.equal(people(a), people(b), 'at ' + t)
    roamed.cat = roamed.cat || !a.roam.cat.home
    roamed.dog = roamed.dog || !a.roam.dog.home
    assert.ok(b.roam.cat.home && b.roam.dog.home)
    // People walk straight through a pet's tile.
    for (const who of ['cat', 'dog']) {
      const at = tileOf(a.roam[who])
      if (!a.roam[who].home && [a.kasey, ...crew.map(key => a.crew[key]), ...a.visitors].some(p => p.path && same(tileOf(p), at))) crossed++
    }
  }
  assert.ok(roamed.cat && roamed.dog)
  assert.ok(crossed > 0, 'and somebody did walk through one')
  assert.equal(JSON.stringify([findPath([12, 11], standTile('composer')), findPath(layout.door, layout.table.waiting[0]),
    findPath(layout.table.sides.artist.tile, layout.stations.artist.seat)]), before)
})

test('calm and reduced motion keep both pets at home and still', () => {
  const room = busyRoom()
  const rest = advance(null, everyone(), [], 0, false).roam
  for (const options of [{ reduced: true }, { calm: true }, { reduced: true, calm: true }]) {
    const { reduced = false, calm = false } = options
    let scene = null
    for (let t = 0; t < 700000; t += 100) {
      const effects = room.effects(t)
      if (t % 60000 === 30000) effects.push(stroll)
      scene = advance(scene, room.snap(t), effects, t ? 100 : 0, reduced, withDog, calm)
      room.see(scene)
      for (const who of ['cat', 'dog']) {
        const p = scene.roam[who]
        assert.deepEqual([p.home, p.mode, p.x, p.y, p.ax, p.ay, p.z, p.path, p.pose, p.frame, p.happy, p.doing],
          [true, 'home', rest[who].x, rest[who].y, rest[who].ax, rest[who].ay, rest[who].z, null, rest[who].pose, 0, false, 'home'], who + ' at ' + t)
      }
      assert.equal(scene.roam.cat.blink, false)
      assert.deepEqual(scene.particles, [])
      assert.deepEqual(scene.pets, { cat: { ear: false, tall: false }, dog: { wag: false, up: false, until: 0 } })
    }
    assert.ok(scene.t > 2 * CAT_CYCLE_MS, 'through two of her outings')

    // Petted in a still room: one frame of pleasure, held, and nothing that moves.
    scene = advance(scene, room.snap(scene.t), [pet('cat'), pet('dog')], 0, reduced, withDog, calm)
    const frames = new Set()
    for (let t = 0; t < PET_MS + 500; t += 50) {
      const { cat, dog } = scene.roam
      frames.add(JSON.stringify([cat.happy, cat.blink, cat.frame, cat.ax, cat.ay, dog.happy, dog.frame, dog.ax, dog.ay, scene.pets.dog]))
      assert.deepEqual(scene.particles, [])
      assert.equal(cat.home && dog.home, true)
      assert.equal(cat.happy, t < PET_MS)
      scene = advance(scene, room.snap(scene.t), [], 50, reduced, withDog, calm)
    }
    assert.equal(frames.size, 2, 'petted, then not')
    assert.equal(scene.roam.cat.blink, false)
  }
  // Calm in the middle of an outing: both are back in their places at once, and stay.
  const snap = everyone({ composer: working() })
  let scene = play(null, snap, 8000)
  scene = advance(scene, snap, [stroll, handoff('composer')], 50, false)
  scene = until(scene, snap, s => !s.roam.cat.home && s.roam.dog.path)
  scene = advance(scene, snap, [], 50, false, undefined, true)
  for (const who of ['cat', 'dog']) {
    assert.deepEqual([scene.roam[who].home, scene.roam[who].x, scene.roam[who].y, scene.roam[who].path], [true, rest[who].x, rest[who].y, null])
  }
})

test('petting: a second or two of purring or wagging, then it is over', () => {
  // Khione in her bed: hearts and a slow blink.
  let scene = play(null, everyone(), 5000, { assets: withDog })
  scene = advance(scene, everyone(), [pet('cat')], 0, false, withDog)
  assert.equal(scene.roam.cat.happy, true)
  assert.equal(scene.roam.dog.happy, false)
  const seen = { hearts: 0, blink: 0, open: 0 }
  for (let t = 0; t < PET_MS; t += 50) {
    const cat = scene.roam.cat
    assert.equal(cat.happy, true, 'at ' + t)
    assert.equal(cat.home, true)
    const hearts = scene.particles.filter(m => m.kind === 'heart')
    for (const m of hearts) {
      assert.equal(m.who, 'khione')
      // Over her head, at the left of the bed.
      assert.ok(m.x >= layout.cat.x && m.x <= layout.cat.x + 12 && m.y < layout.cat.y && m.y > layout.cat.y - 20)
    }
    seen.hearts += hearts.length ? 1 : 0
    seen[cat.blink ? 'blink' : 'open']++
    scene = advance(scene, everyone(), [], 50, false, withDog)
  }
  assert.ok(seen.hearts > 20 && seen.blink > 15 && seen.open > 3, JSON.stringify(seen))
  assert.equal(scene.roam.cat.happy, false)
  scene = advance(scene, everyone(), [], 1000, false, withDog)
  assert.deepEqual([scene.roam.cat.happy, scene.roam.cat.blink, scene.particles.filter(m => m.kind === 'heart').length], [false, false, 0])

  // Oreo on the rug: head up, tail going hard, tongue out; then down again.
  scene = advance(scene, everyone(), [pet('dog')], 0, false, withDog)
  let wags = 0, wagging = false
  const frames = new Set()
  for (let t = 0; t < PET_MS; t += 50) {
    const dog = scene.roam.dog
    assert.deepEqual([dog.happy, dog.home, scene.pets.dog.up], [true, true, true], 'at ' + t)
    assert.equal(scene.roam.cat.happy, false)
    frames.add(dog.pose + dog.frame)
    if (scene.pets.dog.wag && !wagging) wags++
    wagging = scene.pets.dog.wag
    scene = advance(scene, everyone(), [], 50, false, withDog)
  }
  assert.ok(wags >= 4 && wags <= 5, wags + ' wags: hard, but no flicker')
  assert.deepEqual([...frames].sort(), ['sit2', 'sit3'], 'wagging and panting, turn about')
  assert.deepEqual([scene.roam.dog.happy, scene.roam.dog.pose], [false, 'sleep'])
  // Petting again starts the moment again; anything else that is asked to be petted is nothing.
  scene = advance(scene, everyone(), [pet('dog')], 0, false, withDog)
  scene = advance(scene, everyone(), [pet('dog')], 1000, false, withDog)
  scene = advance(scene, everyone(), [], 1000, false, withDog)
  assert.equal(scene.roam.dog.happy, true)
  const strange = advance(scene, everyone(), [pet('kasey'), pet('__proto__'), pet(), { t: 'pet' }, { t: 'stroll', who: 'dog' }], 5000, false, withDog)
  assert.deepEqual([strange.roam.cat.happy, strange.roam.dog.happy, strange.roam.cat.home, strange.roam.dog.home], [false, false, true, true])

  // Out and about they stop for it, then go on to where they were going.
  const snap = everyone({ composer: working() })
  scene = play(null, snap, 8000)
  scene = advance(scene, snap, [stroll, handoff('composer')], 50, false)
  scene = until(scene, snap, s => s.roam.cat.path && s.roam.cat.p > 0 && s.roam.dog.path && s.roam.dog.p > 0)
  scene = advance(scene, snap, [pet('cat'), pet('dog')], 0, false)
  const held = { cat: [scene.roam.cat.x, scene.roam.cat.y], dog: [scene.roam.dog.x, scene.roam.dog.y] }
  for (let t = 0; t < PET_MS; t += 50) {
    for (const who of ['cat', 'dog']) {
      const p = scene.roam[who]
      assert.deepEqual([p.x, p.y, p.happy, p.pose, p.home], [...held[who], true, 'sit', false], who + ' at ' + t)
    }
    assert.equal(scene.roam.cat.frame, 3, 'the happy frame')
    scene = advance(scene, snap, [], 50, false)
  }
  const there = until(scene, snap, s => s.roam.cat.mode === 'stay')
  assert.equal(there.roam.cat.on, 'composer')
  const back = until(there, snap, s => s.roam.cat.home && s.roam.dog.home)
  assert.deepEqual(tileOf(back.roam.dog), homes.dog)
})

// ---- The renderer ----

function renderer(search = '?procedural=1&hour=12') {
  const source = fs.readFileSync(require.resolve('../public/game'), 'utf8')
  // `calls`: every blit, whether straight to the room or by way of the off-screen cell.
  const calls = [], fills = []
  const ctx = {
    scale() {},
    clearRect() {},
    fillRect(...args) { fills.push(args) },
    drawImage(image, ...args) { calls.push(args) }
  }
  const canvas = { getContext: () => ctx, style: {} }
  const env = vm.createContext({
    CrewAnim: anim, CrewAssets: require('../public/assets'),
    document: { querySelector: () => canvas, createElement: () => ({ getContext: () => ctx }), documentElement: { clientWidth: 1300 } },
    matchMedia: () => ({ matches: false }),
    URLSearchParams, location: { search }, innerWidth: 1300, innerHeight: 800,
    performance, addEventListener() {}
  })
  vm.runInContext(source.slice(source.indexOf('const { layout'), source.indexOf('function play('))
    .replace('export { layout }', ''), env)
  const draw = code => vm.runInContext(code, env)
  return { env, calls, fills, draw, show(scene) {
    env.shown = scene
    calls.length = fills.length = 0
    draw('scene = shown; snapshot = {}; render()')
  } }
}
const base = { version: 1, tile: 32, scale: 2, palette: [] }
const cells = y => [0, 1, 2, 3].map(i => [i * 48, y, 48, 40])
const sheet = name => ({ image: 'pets/' + name + '.png', frameWidth: 48, frameHeight: 40,
  animations: Object.fromEntries(petPoses.map((pose, row) => [pose, cells(row * 40)])) })
const pets = { khione: sheet('khione'), oreo: sheet('oreo') }

test('the optional pet sheets: used when they are there, code-drawn pets when they are not', () => {
  assert.deepEqual(petIds, ['khione', 'oreo'])
  assert.deepEqual(petPoses, ['walk_down', 'walk_up', 'walk_left', 'walk_right', 'sit', 'sleep'])
  // No `pets` in the manifest, or an empty one: no error, and nothing to look up.
  for (const raw of [base, { ...base, pets: {} }]) {
    const none = validate(raw)
    assert.deepEqual(none.errors, [])
    assert.deepEqual(none.pets, {})
    assert.equal(lookup(none, new Map(), 'pet', 'khione', 'sit', 0), null)
  }
  assert.equal(lookup({ scale: 1, characters: {}, tiles: { frames: {} } }, new Map(), 'pet', 'khione', 'sit', 0), null, 'an older manifest object')

  const assets = validate({ ...base, pets })
  assert.deepEqual(assets.errors, [])
  assert.deepEqual(Object.keys(assets.pets), ['khione', 'oreo'])
  const images = new Map()
  assert.equal(lookup(assets, images, 'pet', 'khione', 'sit', 0), null, 'declared, not loaded yet')
  images.set('pets/khione.png', { naturalWidth: 192, naturalHeight: 240 })
  assert.deepEqual(lookup(assets, images, 'pet', 'khione', 'sit', 3).rect, [144, 160, 48, 40])
  assert.deepEqual(lookup(assets, images, 'pet', 'khione', 'walk', 2, 'left').rect, [96, 80, 48, 40])
  assert.deepEqual(lookup(assets, images, 'pet', 'khione', 'walk', 5, 'down').rect, [48, 0, 48, 40], 'frames wrap')
  assert.deepEqual(lookup(assets, images, 'pet', 'khione', 'sleep', 1).rect, [48, 200, 48, 40])
  assert.equal(lookup(assets, images, 'pet', 'oreo', 'sit', 0), null, 'each sheet on its own')
  assert.equal(lookup(assets, images, 'pet', 'rex', 'sit', 0), null)
  assert.equal(lookup(assets, images, 'pet', 'khione', 'celebrate', 0), null)
  // A sheet that loaded too small is not drawn from where it has no pixels.
  images.set('pets/oreo.png', { naturalWidth: 192, naturalHeight: 200 })
  assert.ok(lookup(assets, images, 'pet', 'oreo', 'sit', 0))
  assert.equal(lookup(assets, images, 'pet', 'oreo', 'sleep', 0), null)

  // A sheet is all or nothing, and a bad one leaves the rest of the manifest alone.
  const bad = (change, message) => {
    const copy = JSON.parse(JSON.stringify({ ...base, pets, characters: {} }))
    change(copy.pets)
    const result = validate(copy)
    assert.ok(result.errors.some(error => message.test(error)), message + ' in ' + JSON.stringify(result.errors))
    assert.equal(result.pets.khione, undefined)
    assert.ok(result.pets.oreo)
  }
  bad(p => { p.khione.frameWidth = 32 }, /khione expected 48x40 frame size/)
  bad(p => { p.khione.animations.sit.pop() }, /khione\.sit expected 4 frames/)
  bad(p => { delete p.khione.animations.sleep }, /khione\.sleep expected 4 frames/)
  bad(p => { p.khione.animations.walk_up[1] = [0, 40, 48, 40] }, /khione\.walk_up\[1\] expected at 48,40/)
  bad(p => { p.khione.animations.sit[0] = [0, 160, 46, 40] }, /khione\.sit\[0\]/)
  bad(p => { p.khione.animations.idle = cells(0) }, /khione\.animations/)
  bad(p => { p.khione.image = '../khione.png' }, /khione invalid image path/)
  bad(p => { p.khione = null }, /khione/)
  assert.ok(validate({ ...base, pets: { ...pets, rex: sheet('rex') } }).errors.length, 'only the two pets')
  assert.ok(validate({ ...base, pets: [] }).errors.length)
  // At scale 1 the cells are 24 by 20.
  const small = sheet('khione')
  Object.assign(small, { frameWidth: 24, frameHeight: 20,
    animations: Object.fromEntries(petPoses.map((pose, row) => [pose, [0, 1, 2, 3].map(i => [i * 24, row * 20, 24, 20])])) })
  assert.deepEqual(validate({ version: 1, tile: 16, palette: [], pets: { khione: small } }).errors, [])
})

test('loader fetches the pet sheets beside the rest, and a missing one is not an error', async () => {
  const pending = [], messages = [], ready = []
  const env = {
    console: { info: message => messages.push(message), error: assert.fail, warn: assert.fail },
    fetch: async () => ({ ok: true, json: async () => ({ ...base, pets, tiles: { image: 'tileset.png', frames: {} } }) }),
    Image: class { set src(url) { pending.push({ url, image: this }) } }
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/assets'), 'utf8'), env)
  let manifest = null
  await env.CrewAssets.load(assets => { manifest = assets }, path => ready.push(path))
  assert.deepEqual(pending.map(p => p.url), ['/assets/tileset.png', '/assets/pets/khione.png', '/assets/pets/oreo.png'])
  pending[1].image.onerror()
  pending[2].image.onload()
  assert.deepEqual(ready, ['pets/oreo.png'])
  assert.deepEqual(Object.keys(manifest.pets), ['khione', 'oreo'])
})

test('renderer: a frame of the sheet when it has loaded, else a pet drawn in code inside its cell', () => {
  const { env, calls, fills, draw } = renderer()
  // Code-drawn: every pose, frame and direction of both pets fills something, all of it inside
  // the 24 by 20 cell, with the feet on its second row from the bottom.
  const drawn = new Set()
  for (const who of ['cat', 'dog']) {
    for (const pose of ['walk', 'sit', 'sleep']) {
      for (const dir of pose === 'walk' ? ['down', 'up', 'left', 'right'] : ['down']) {
        for (let frame = 0; frame < 4; frame++) {
          fills.length = 0
          draw(`drawPet('${who}', '${pose}', ${frame}, '${dir}', 100, 60)`)
          assert.ok(fills.length > 20, who + ' ' + pose)
          let bottom = 0
          for (const [x, y, w, h] of fills) {
            assert.ok(x >= 100 && y >= 60 && x + w <= 124 && y + h <= 80, [who, pose, dir, frame, x, y, w, h].join(' '))
            bottom = Math.max(bottom, y + h)
          }
          assert.ok(bottom === 79 || bottom === 78, 'feet at ' + bottom)
          drawn.add(JSON.stringify(fills))
          assert.deepEqual(calls, [])
        }
      }
    }
  }
  assert.ok(drawn.size >= 30, 'the frames differ: ' + drawn.size)
  // With the sheet: one blit of the right cell, at half its art size, and nothing drawn in code.
  env.manifest = validate({ ...base, pets, tiles: { image: 't.png', frames: {} } })
  draw("assets = manifest; images.set('pets/khione.png', { naturalWidth: 192, naturalHeight: 240 })")
  fills.length = 0
  draw("drawPet('cat', 'walk', 2, 'right', 100, 60); drawPet('cat', 'sleep', 1, 'down', 10, 20)")
  assert.deepEqual(calls, [[96, 120, 48, 40, 100, 60, 24, 20], [48, 200, 48, 40, 10, 20, 24, 20]])
  assert.deepEqual(fills, [])
  // Oreo's has not loaded: he is still drawn in code.
  calls.length = 0
  draw("drawPet('dog', 'sit', 0, 'down', 100, 60)")
  assert.deepEqual(calls, [])
  assert.ok(fills.length > 20)
})

test('renderer: her bed is empty exactly while she is away, and Oreo is not on the rug while he is out', () => {
  const { env, calls, fills, draw, show } = renderer()
  const frames = { cat: [0, 0, 46, 28], cat_blink: [46, 0, 46, 28], cat_bed: [92, 0, 46, 28], dog: [0, 28, 48, 36] }
  env.manifest = validate({ ...base, pets, tiles: { image: 't.png', frames } })
  assert.deepEqual(env.manifest.errors, [])
  draw("assets = manifest; images.set('t.png', { naturalWidth: 256, naturalHeight: 128 })")
  draw("images.set('pets/khione.png', { naturalWidth: 192, naturalHeight: 240 }); images.set('pets/oreo.png', { naturalWidth: 192, naturalHeight: 240 })")
  const bedAt = [layout.cat.x - 2, layout.cat.y - 3, 23, 14]
  const from = rect => calls.filter(call => call.slice(0, 4).join() === rect.join())
  const snap = everyone({ composer: working() })
  let scene = play(null, snap, 8000, { assets: env.manifest })
  // At home: the `cat` tile in the bed and the `dog` tile on the rug; no sheet, no empty bed.
  show(scene)
  assert.equal(from(frames.cat).length + from(frames.cat_blink).length, 1)
  assert.deepEqual(from(frames.cat)[0]?.slice(4) ?? from(frames.cat_blink)[0].slice(4), bedAt)
  assert.equal(from(frames.cat_bed).length, 0)
  assert.equal(calls.filter(call => call[2] === 48 && call[3] === 36).length >= 1, true, 'the dog tile')
  assert.equal(calls.filter(call => call[2] === 48 && call[3] === 40).length, 0, 'no sheet frame at home')
  assert.equal(draw('petHits.length'), 2)

  // Away: at every step the bed is drawn empty if and only if she is out of it, and she is a
  // frame of her sheet wherever the model has her.
  scene = advance(scene, snap, [stroll, handoff('composer')], 50, false, env.manifest)
  let away = 0, dogOut = 0
  until(scene, snap, s => away > 0 && s.roam.cat.home && s.roam.dog.home, { assets: env.manifest, limit: 90000, each: s => {
    if (s.t % 250) return
    show(s)
    const { cat, dog } = s.roam
    const tiles = from(frames.cat).length + from(frames.cat_blink).length
    assert.equal(from(frames.cat_bed).length, cat.home ? 0 : 1, 'at ' + s.t)
    assert.equal(tiles, cat.home ? 1 : 0, 'at ' + s.t)
    const sheets = calls.filter(call => call[2] === 48 && call[3] === 40)
    assert.equal(sheets.length, (cat.home ? 0 : 1) + (dog.home ? 0 : 1))
    assert.equal(calls.filter(call => call.slice(0, 4).join() === frames.dog.join()).length > 0, dog.home, 'the rug at ' + s.t)
    if (!cat.home) {
      away++
      assert.deepEqual(from(frames.cat_bed)[0].slice(4), bedAt)
      assert.ok(sheets.some(call => call[4] === cat.ax - 12 && call[5] === cat.ay - 19 && call[6] === 24 && call[7] === 20))
    }
    if (!dog.home) dogOut++
  } })
  assert.ok(away > 20 && dogOut > 10)

  // Without a `cat_bed` tile the empty bed is drawn in code, inside the bed's own footprint;
  // and with no art at all (`?procedural=1`) likewise.
  const out = until(scene, snap, s => s.roam.cat.mode === 'stay', { assets: env.manifest })
  for (const tiles of [{ cat: frames.cat }, null]) {
    env.manifest = tiles ? validate({ ...base, tiles: { image: 't.png', frames: tiles } }) : null
    draw('assets = manifest')
    fills.length = calls.length = 0
    draw(`emptyBed(${layout.cat.x}, ${layout.cat.y})`)
    assert.ok(fills.length > 4)
    assert.deepEqual(calls, [])
    for (const [x, y, w, h] of fills) assert.ok(x >= bedAt[0] && y >= bedAt[1] && x + w <= bedAt[0] + 23 && y + h <= bedAt[1] + 14, [x, y, w, h].join())
    show(out)
    assert.equal(from(frames.cat).length, 0, 'no cat in the bed')
  }
})

test('renderer: a click or a tap on a pet finds it, at any size, and nothing else is harder to click', () => {
  const { env, draw, show } = renderer()
  const snap = everyone({ composer: working() })
  let scene = play(null, snap, 8000)
  show(scene)
  const hit = (x, y, width = 800) => draw(`JSON.stringify(hitTest(${x}, ${y}, ${width}) ?? null)`)
  const cat = scene.roam.cat, dog = scene.roam.dog
  // At home: on her bed, and on him.
  assert.equal(JSON.parse(hit(layout.cat.x + 10, layout.cat.y + 4)).pet, 'cat')
  assert.equal(JSON.parse(hit(dog.ax, dog.ay - 6)).pet, 'dog')
  assert.equal(hit(200, 60), 'null', 'bare floor')
  // The board, the desks and the people are what they were.
  const everyHit = JSON.parse(draw('JSON.stringify(hits)'))
  for (const key of ['board', 'kasey', 'composer', 'writer', 'visitor']) assert.ok(everyHit.some(box => box.key === key), key)
  // A fingertip: the target is 44 CSS pixels across wherever the pet's own box is smaller. On a
  // phone (339 CSS pixels wide) a tap 6 room pixels off her bed still pets her; on a desktop
  // at 800, where she is big enough, it does not.
  assert.equal(JSON.parse(hit(layout.cat.x - 8, layout.cat.y + 4, 339)).pet, 'cat')
  assert.equal(hit(layout.cat.x - 8, layout.cat.y + 4, 800), 'null')
  assert.equal(hit(layout.cat.x - 2 - 22 * 400 / 339, layout.cat.y + 4, 339), 'null', 'and no further than that')
  for (const box of everyHit) {
    for (const width of [339, 800, 1600]) {
      const got = JSON.parse(hit(box.x + box.w / 2, box.y + box.h / 2, width))
      assert.ok(got.key === box.key || got.pet, 'the middle of ' + box.key + ' at ' + width)
    }
  }

  // Out and about the box goes with them, and a name tag shows while one is petted.
  scene = advance(scene, snap, [stroll, handoff('composer')], 50, false)
  scene = until(scene, snap, s => s.roam.cat.mode === 'walk' && s.roam.dog.path && !s.roam.cat.home && s.t > 10000)
  show(scene)
  const boxes = JSON.parse(draw('JSON.stringify(petHits)'))
  assert.deepEqual(boxes.map(b => b.pet), ['cat', 'dog'])
  for (const box of boxes) {
    const p = scene.roam[box.pet]
    assert.deepEqual([box.x, box.y, box.w, box.h], [p.ax - 12, p.ay - 19, 24, 20])
    assert.equal(JSON.parse(hit(p.ax, p.ay - 5)).pet, box.pet)
  }
  assert.equal(hit(layout.cat.x + 10, layout.cat.y + 4), 'null', 'nobody in the bed to pet')
  env.tags = []
  draw('label = (text, x, y) => tags.push([text, x, y])')
  show(scene)
  assert.ok(!env.tags.some(tag => tag[0] === 'Khione' || tag[0] === 'Oreo'))
  env.tags.length = 0
  draw(`pointer = [${scene.roam.cat.ax}, ${scene.roam.cat.ay - 5}]`)
  show(scene)
  assert.equal(draw('hover'), 'cat')
  assert.equal(JSON.stringify(env.tags.filter(tag => tag[0] === 'Khione')), JSON.stringify([['Khione', scene.roam.cat.ax, scene.roam.cat.ay + 4]]))
  // She walks out from under the mouse: the tag does not follow her.
  const moved = until(scene, snap, s => Math.abs(s.roam.cat.ax - scene.roam.cat.ax) + Math.abs(s.roam.cat.ay - scene.roam.cat.ay) > 40)
  env.tags.length = 0
  show(moved)
  assert.equal(draw('hover'), null)
  assert.equal(env.tags.filter(tag => tag[0] === 'Khione').length, 0)
  draw('pointer = null')
  env.tags.length = 0
  show(advance(scene, snap, [pet('dog')], 0, false))
  assert.equal(env.tags.filter(tag => tag[0] === 'Oreo').length, 1)
  assert.equal(env.tags.filter(tag => tag[0] === 'Khione').length, 0)
})

test('the page: pets are named, petting is wired for pointer and keyboard, and the model draws nothing by chance', () => {
  const page = fs.readFileSync(require.resolve('../public/index.html'), 'utf8')
  const source = fs.readFileSync(require.resolve('../public/game.js'), 'utf8')
  assert.match(page, /aria-label="[^"]*Khione the cat and Oreo the dog[^"]*"/)
  assert.match(page, /<button type="button" id="pet-cat"[^>]*>.*Khione.*<\/button>/)
  assert.match(page, /<button type="button" id="pet-dog"[^>]*>.*Oreo.*<\/button>/)
  assert.doesNotMatch(page, /pet-(cat|dog)"[^>]*(disabled|tabindex="-1")/)
  assert.match(source, /button\.addEventListener\('click', \(\) => stroke\(who\)\)/)
  assert.match(source, /if \(hit\?\.pet\) stroke\(hit\.pet\)\s+else if \(hit\?\.key === 'board'\) panel\.showBoard\(\)\s+else if \(hit\) panel\.select\(hit\.key\)/)
  assert.match(source, /queued\.push\(\{ t: 'pet', who \}\)/)
  assert.match(source, /hitTest\(event\.offsetX \* W \/ canvas\.clientWidth, event\.offsetY \* H \/ canvas\.clientHeight, canvas\.clientWidth\)/)
  assert.match(source, /const petNames = \{ cat: 'Khione', dog: 'Oreo' \}/)
  const drawing = source.slice(source.indexOf('// ---- The pets, out of their places ----'), source.indexOf('function decorThings()'))
  assert.ok(drawing.length > 4000)
  assert.doesNotMatch(drawing, /Math\.random|Date\.now|performance\.now|new Date/)
  // What each is doing, in the words the buttons say.
  const { draw } = renderer()
  const words = (who, pet) => draw(`roster = [{ id: 'writer', label: 'Writer' }, { id: 'kasey', label: 'Kasey' }]; petWords('${who}', ${JSON.stringify(pet)})`)
  assert.equal(words('cat', { doing: 'home' }), 'in her bed')
  assert.equal(words('cat', { doing: 'desk', on: 'writer', asleep: true }), "asleep on Writer's desk")
  assert.equal(words('cat', { doing: 'window' }), 'under the window')
  assert.equal(words('dog', { doing: 'home' }), 'on the rug by the table')
  assert.equal(words('dog', { doing: 'kasey' }), 'out with Kasey')
  assert.equal(words('dog', { doing: 'crew', with: 'writer' }), 'meeting Writer')
})

test('demo: Khione leaves her bed for a working desk and Oreo follows Kasey out and back, inside one loop', () => {
  const { frames, duration } = demo.build(1765800000000)
  const cues = frames.flatMap(frame => frame.cues.map(cue => ({ at: frame.at, ...cue })))
  assert.deepEqual(cues, [{ at: 24000, t: 'stroll', who: 'cat', stay: 20000 }])
  assert.deepEqual(demo.build(1765800000000).frames.map(f => f.cues), frames.map(f => f.cues))
  let cursor = null, scene = null
  const story = []
  const tell = (what, when) => { if (when && !story.includes(what)) story.push(what) }
  for (const frame of frames) {
    const step = anim.effectsCursor(cursor, frame.snapshot)
    cursor = step.cursor
    scene = advance(scene, frame.snapshot, step.play.concat(frame.cues), 0, false)
    const next = frames[frames.indexOf(frame) + 1]?.at ?? duration
    for (let t = frame.at; t < next; t += 50) {
      scene = advance(scene, frame.snapshot, [], 50, false)
      const { cat, dog } = scene.roam, job = scene.kasey.job
      tell('Oreo gets up as Kasey walks out', dog.doing === 'kasey' && job?.phase === 'out' && job.to === 'researcher')
      tell('sits by the desk', dog.doing === 'kasey' && job?.phase === 'give' && dog.pose === 'sit' && !dog.path)
      tell('follows him back', dog.doing === 'kasey' && job?.phase === 'back' && dog.pose === 'walk')
      tell('and lies down again', story.includes('follows him back') && dog.home && dog.pose === 'sleep')
      tell('Khione leaves her bed', !cat.home && cat.doing === 'walk')
      tell('settles on a working desk', cat.mode === 'stay' && cat.on != null && scene.actors[cat.on].pose === 'sit' && scene.actors[cat.on].status !== 'idle')
      tell('naps there', cat.asleep && cat.on != null)
      tell('and is back in her bed', story.includes('naps there') && cat.home)
    }
  }
  assert.deepEqual(story, ['Oreo gets up as Kasey walks out', 'sits by the desk', 'follows him back', 'and lies down again',
    'Khione leaves her bed', 'settles on a working desk', 'naps there', 'and is back in her bed'])
  assert.ok(scene.roam.cat.home && scene.roam.dog.home, 'the loop ends as it began')
  const page = fs.readFileSync(require.resolve('../public/game.js'), 'utf8')
  assert.match(page, /queued\.push\(\.\.\.frame\.cues\)/, 'the page plays the cues')
})
