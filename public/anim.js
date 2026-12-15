// Pure animation model for the cottage: no DOM, no clock, no randomness.
// Browser: a classic script that defines `CrewAnim`. Node: `require('../public/anim.js')`.
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.CrewAnim = api
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const TILE = 16, COLS = 20, ROWS = 13, FLOOR_TOP = 3
  const EFFECT_TTL_MS = 10000
  const SPEED = 72            // px per second
  const GIVE_MS = 400
  const CELEBRATE_MS = 1500
  const PUFF_MS = 900
  const STEP_MS = 250         // at most one footstep sound per this long
  const MAX_WAITING = 3       // Kasey's handoffs waiting beyond this are skipped, oldest first
  const BUBBLE_CHARS = 16
  const PROJECT_CHARS = 12
  const VISIBLE_SLOTS = 4
  const STATUSES = ['idle', 'handed', 'working', 'lost']

  // Tile coordinates [column, row]. Seats mark the tile under each character's feet.
  const layout = {
    door: [18, 2],
    stations: {
      builder:           { desk: [2, 4], seat: [2, 5] },
      writer:            { desk: [7, 4], seat: [7, 5] },
      researcher:        { desk: [12, 4], seat: [12, 5] },
      visitor:           { desk: [16, 4], seat: [16, 5] },
      kasey:             { desk: [9, 7], seat: [9, 8] },
      artist:            { desk: [2, 10], seat: [2, 11] },
      composer:          { desk: [7, 10], seat: [7, 11] },
      codex:             { desk: [12, 10], seat: [12, 11] },
      'deep-researcher': { desk: [17, 10], seat: [17, 11] }
    },
    // Slot 0 sits at the hot desk; 1 to 3 stand beside it.
    hotdesk: [[16, 5], [18, 5], [14, 5], [17, 7]],
    hotdeskStand: [15, 6],
    // Optional art uses logical top-left pixels. Only the base occupies floor tiles.
    optional: {
      lantern: { x: 206, y: 3 },
      scroll: { x: 0, y: 0 },
      shoji: { x: 34, y: 104, base: [[2, 8], [3, 8], [4, 8]] },
      bonsai: { x: 288, y: 100, base: [[18, 7]] },
      tea_set: { x: 304, y: 106, base: [[19, 7]] },
      coat_rack: { x: 267, y: 26, base: [[16, 3], [17, 3]] },
      umbrella_stand: { x: 310, y: 44, base: [[19, 3]] }
    },
    // Plants, lamps and the cat bed.
    decor: [[0, 3], [12, 3], [19, 5], [19, 6], [1, 8], [14, 9], [4, 7], [18, 8],
            [15, 7], [16, 7], [15, 8], [16, 8]]
  }

  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
  const arr = value => Array.isArray(value) ? value : []
  const str = value => typeof value === 'string' ? value : ''
  const int = value => Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  const isCrew = key => typeof key === 'string' && own(layout.stations, key) && key !== 'kasey' && key !== 'visitor'
  const validSlot = slot => Number.isInteger(slot) && slot >= 0 && slot < VISIBLE_SLOTS

  function truncate(text, max) {
    const points = Array.from(str(text))
    return points.length > max ? points.slice(0, Math.max(0, max - 1)).join('') + '…' : points.join('')
  }

  function clone(value) {
    if (Array.isArray(value)) return value.map(clone)
    if (value && typeof value === 'object') {
      const copy = {}
      for (const key of Object.keys(value)) copy[key] = clone(value[key])
      return copy
    }
    return value
  }

  // ---- Effects cursor (DESIGN.md 5.1) ----

  // cursor: null before the first snapshot, else { epoch, lastEffectId }.
  // Returns the next cursor and the effects to play, in id order.
  function effectsCursor(cursor, snapshot, ttl) {
    const limit = typeof ttl === 'number' ? ttl : EFFECT_TTL_MS
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : {}
    const effects = arr(snap.effects).filter(e => e && typeof e === 'object' && Number.isFinite(e.id))
    const newest = effects.reduce((most, e) => Math.max(most, e.id), 0)
    const epoch = snap.epoch === undefined ? null : snap.epoch
    if (!cursor || cursor.epoch !== epoch) return { cursor: { epoch, lastEffectId: newest }, play: [] }
    const now = Number.isFinite(snap.now) ? snap.now : NaN
    const play = effects
      .filter(e => e.id > cursor.lastEffectId && Number.isFinite(e.at) && now - e.at <= limit)
      .sort((a, b) => a.id - b.id)
    return { cursor: { epoch, lastEffectId: Math.max(cursor.lastEffectId, newest) }, play }
  }

  // ---- Floor plan ----

  // Keep depth tied to the floor even when the sprite sits higher.
  function characterPosition(x, y, pose) {
    return { x, y: y - (pose === 'sit' ? 15 : 13), z: y + 11 }
  }

  function chairPositions(scene, scale = 1) {
    return Object.entries(layout.stations).map(([id, station]) => {
      let seated = scene.actors[id]?.pose === 'sit'
      if (id === 'kasey') seated = scene.kasey.pose === 'sit'
      if (id === 'visitor') seated = scene.visitors.some(v => v.slot === 0 && v.pose === 'sit')
      const [c, row] = station.seat
      const y = row * TILE
      // Offset the three-quarter back to the left and expose the legs below the sit cell.
      if (seated && scale === 2) return { x: c * TILE - 2, y: y - 4, z: y + 9 }
      return { x: c * TILE, y: y - (seated ? 5 : 7), z: y + 9 }
    })
  }

  const blocked = new Set()
  for (const [id, station] of Object.entries(layout.stations)) {
    const half = id === 'kasey' ? 2 : 1
    for (let c = station.desk[0] - half; c <= station.desk[0] + half; c++) blocked.add(c + ',' + station.desk[1])
    blocked.add(station.seat.join())
  }
  for (const tile of layout.decor) blocked.add(tile.join())

  const optionalBases = new Map()
  for (const [name, item] of Object.entries(layout.optional)) {
    for (const tile of item.base || []) optionalBases.set(tile.join(), name)
  }

  const isDoor = (c, r) => c === layout.door[0] && r === layout.door[1]
  const onFloor = (c, r) => (c >= 0 && c < COLS && r >= FLOOR_TOP && r < ROWS) || isDoor(c, r)
  function isBlocked(c, r, assets) {
    const key = c + ',' + r
    return !onFloor(c, r) || blocked.has(key) || Boolean(assets?.tiles?.frames[optionalBases.get(key)])
  }

  // Shortest 4-direction tile path. The two ends may be seats; everything between is free floor.
  function findPath(from, to, assets) {
    const goal = to.join()
    if (from.join() === goal) return [from.slice()]
    const parent = new Map([[from.join(), null]])
    const queue = [from]
    for (let head = 0; head < queue.length; head++) {
      const [c, r] = queue[head]
      for (const [dc, dr] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
        const next = [c + dc, r + dr], key = next.join()
        if (parent.has(key) || !onFloor(next[0], next[1])) continue
        if (key !== goal && isBlocked(...next, assets)) continue
        parent.set(key, queue[head])
        if (key === goal) {
          const path = [next]
          for (let step = queue[head]; step; step = parent.get(step.join())) path.unshift(step)
          return path
        }
        queue.push(next)
      }
    }
    return [from.slice(), to.slice()]
  }

  // Where Kasey stands to hand a paper to the actor at this desk.
  function standTile(key) {
    if (key === 'visitor') return layout.hotdeskStand.slice()
    const [c, r] = layout.stations[key].seat
    return [c + (c < COLS / 2 ? 1 : -1), r]
  }

  // 'seat:kasey', 'desk:<actor>', 'hotdesk:<slot>', 'door' -> tile, or null.
  function anchor(name) {
    const [kind, id] = str(name).split(':')
    if (kind === 'door') return layout.door.slice()
    if (kind === 'seat' && own(layout.stations, id)) return layout.stations[id].seat.slice()
    if (kind === 'desk' && isCrew(id)) return standTile(id)
    if (kind === 'hotdesk' && validSlot(Number(id))) return layout.hotdesk[Number(id)].slice()
    return null
  }

  // ---- Bubbles ----

  // The one line shown over an agent or visitor: { text, dim } or null.
  function bubbleLine(bubble, status, max) {
    const width = max || BUBBLE_CHARS
    const b = bubble && typeof bubble === 'object' ? bubble : {}
    if (status === 'lost') return { text: truncate(str(b.text) || 'lost track', width), dim: true }
    const tool = str(b.tool), detail = str(b.detail)
    const line = tool ? (detail ? tool + ' ' + detail : tool) : str(b.text)
    if (line) return { text: truncate(line, width), dim: false }
    return status === 'working' ? { text: 'thinking', dim: false } : null
  }

  // Kasey's bubble: unique project names in order, each busy, idle or alert; three, then +N.
  function kaseyBubble(kasey) {
    const projects = new Map()
    for (const session of arr(kasey && kasey.sessions)) {
      if (!session || typeof session !== 'object') continue
      const name = str(session.project) || 'unknown'
      const seen = projects.get(name) || { busy: false, alert: false }
      seen.busy = seen.busy || session.status === 'busy'
      seen.alert = seen.alert || Boolean(session.alert)
      projects.set(name, seen)
    }
    if (!projects.size) return null
    const all = Array.from(projects, ([name, seen]) => ({
      text: truncate(name, PROJECT_CHARS),
      dot: seen.alert ? 'alert' : seen.busy ? 'busy' : 'idle'
    }))
    return { lines: all.slice(0, 3), more: Math.max(0, all.length - 3) }
  }

  // ---- Scene ----

  function initialScene() {
    const [c, r] = layout.stations.kasey.seat
    return {
      t: 0,
      lastStep: -STEP_MS,
      sounds: [],               // [{ name, ok? }] emitted by the last advance
      kasey: { x: c * TILE, y: r * TILE, dir: 'down', pose: 'idle', frame: 0,
               path: null, i: 0, p: 0, job: null, queue: [], bubble: null, alert: false },
      pending: {},              // actor key -> run IDs for handoffs Kasey has not delivered yet
      cheer: {}, puff: {},      // actor key -> scene time the hop or the puff ends
      actors: {},               // actor key -> what to draw at that desk
      visitors: [],
      extraVisitors: 0,
      papers: [],
      bob: 0
    }
  }

  const tileOf = walker => walker.path
    ? walker.path[Math.min(walker.i, walker.path.length - 1)].slice()
    : [Math.round(walker.x / TILE), Math.round(walker.y / TILE)]

  function startWalk(walker, to, assets) {
    walker.path = findPath(tileOf(walker), to, assets)
    walker.i = 0
    walker.p = 0
  }

  function place(walker, tile) {
    walker.x = tile[0] * TILE
    walker.y = tile[1] * TILE
    walker.path = null
    walker.i = 0
    walker.p = 0
  }

  // Moves along the path. Returns true when the walk ended: at the last tile, or at any
  // tile where `interrupt` says to stop.
  function walk(walker, distance, interrupt) {
    while (walker.path) {
      const path = walker.path
      if (walker.i >= path.length - 1) {
        place(walker, path[path.length - 1])
        return true
      }
      const a = path[walker.i], b = path[walker.i + 1]
      walker.dir = b[0] > a[0] ? 'right' : b[0] < a[0] ? 'left' : b[1] < a[1] ? 'up' : 'down'
      const left = TILE - walker.p
      if (distance < left) {
        walker.p += distance
        walker.x = (a[0] + (b[0] - a[0]) * walker.p / TILE) * TILE
        walker.y = (a[1] + (b[1] - a[1]) * walker.p / TILE) * TILE
        return false
      }
      distance -= left
      walker.i++
      walker.p = 0
      walker.x = b[0] * TILE
      walker.y = b[1] * TILE
      if (walker.i < path.length - 1 && interrupt && interrupt()) {
        place(walker, b)
        return true
      }
    }
    return true
  }

  function sound(scene, name, extra) {
    if (name === 'footstep') {
      if (scene.t - scene.lastStep < STEP_MS) return
      scene.lastStep = scene.t
    }
    scene.sounds.push(Object.assign({ name }, extra))
  }

  function release(scene, job) {
    const left = (scene.pending[job.to] || []).filter(id => id !== job.runId)
    if (left.length) scene.pending[job.to] = left
    else delete scene.pending[job.to]
  }

  const findVisitor = (scene, runId) => scene.visitors.find(v => v.runId === runId)

  function newVisitor(runId, slot, label) {
    return { runId, slot, label, mode: 'stay', leaving: false, x: 0, y: 0, dir: 'down', pose: 'idle', frame: 0,
             path: null, i: 0, p: 0, cheerUntil: 0, puffUntil: 0, puff: null, state: 'working',
             bubble: null, alert: false }
  }

  function applyEffect(scene, effect, reduced, assets) {
    if (!effect || typeof effect !== 'object') return
    const runId = str(effect.runId)
    switch (effect.t) {
      case 'handoff': {
        const to = effect.to === 'visitor' ? 'visitor' : isCrew(effect.to) ? effect.to : null
        if (effect.from !== 'kasey' || reduced || !to) {
          // No walk: the paper just appears, because the snapshot already shows it.
          sound(scene, 'handoff')
          break
        }
        const queue = scene.kasey.queue
        queue.push({ id: effect.id, to, runId, slot: validSlot(effect.slot) ? effect.slot : 0, phase: 'wait' })
        if (to !== 'visitor') (scene.pending[to] ??= []).push(runId)
        while (queue.length > MAX_WAITING) release(scene, queue.shift())
        break
      }
      case 'enter': {
        if (reduced || !runId || !validSlot(effect.slot)) break
        let visitor = findVisitor(scene, runId)
        if (!visitor) {
          visitor = newVisitor(runId, effect.slot, str(effect.label))
          place(visitor, layout.door)
          scene.visitors.push(visitor)
        } else if (visitor.mode === 'stay' && !visitor.leaving) break
        visitor.slot = effect.slot
        visitor.mode = 'enter'
        visitor.leaving = false
        startWalk(visitor, layout.hotdesk[effect.slot], assets)
        break
      }
      case 'leave': {
        const visitor = findVisitor(scene, runId)
        if (!visitor) break
        if (reduced) scene.visitors = scene.visitors.filter(v => v !== visitor)
        else visitor.leaving = true
        break
      }
      case 'done': {
        sound(scene, 'done', { ok: effect.ok !== false })
        if (reduced) break
        const until = effect.ok === false ? scene.t + PUFF_MS : scene.t + CELEBRATE_MS
        if (effect.actor === 'visitor') {
          const visitor = findVisitor(scene, runId)
          if (visitor) visitor[effect.ok === false ? 'puffUntil' : 'cheerUntil'] = until
        } else if (isCrew(effect.actor)) {
          scene[effect.ok === false ? 'puff' : 'cheer'][effect.actor] = until
        }
        break
      }
      case 'alert':
        sound(scene, 'alert')
        break
      case 'footstep':
        sound(scene, 'footstep')
        break
    }
  }

  // Reduced motion: every transient sequence ends at once and the snapshot alone decides the scene.
  function settle(scene) {
    const kasey = scene.kasey
    kasey.queue = []
    kasey.job = null
    place(kasey, layout.stations.kasey.seat)
    kasey.dir = 'down'
    scene.pending = {}
    scene.cheer = {}
    scene.puff = {}
    scene.papers = []
    scene.visitors = scene.visitors.filter(v => !v.leaving && v.mode !== 'leave')
    for (const visitor of scene.visitors) {
      visitor.mode = 'stay'
      visitor.cheerUntil = 0
      visitor.puffUntil = 0
      place(visitor, layout.hotdesk[visitor.slot])
    }
  }

  function beginJob(scene, assets) {
    const kasey = scene.kasey
    kasey.job = kasey.queue.shift()
    kasey.job.phase = 'out'
    startWalk(kasey, standTile(kasey.job.to), assets)
  }

  function give(scene) {
    const kasey = scene.kasey, job = kasey.job
    const mine = tileOf(kasey)
    let target, spot
    if (job.to === 'visitor') {
      target = layout.hotdesk[job.slot]
      spot = [target[0] * TILE + 5, target[1] * TILE - 3]
    } else {
      const station = layout.stations[job.to]
      target = station.seat
      spot = [station.desk[0] * TILE - 6, station.desk[1] * TILE + 1]
    }
    const dx = target[0] - mine[0], dy = target[1] - mine[1]
    kasey.dir = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'up' : 'down')
    job.phase = 'give'
    job.until = scene.t + GIVE_MS
    scene.papers.push({ x0: kasey.x + 5, y0: kasey.y - 3, x1: spot[0], y1: spot[1],
                        t0: scene.t, ms: GIVE_MS, x: kasey.x + 5, y: kasey.y - 3 })
    sound(scene, 'handoff')
  }

  function stepKasey(scene, dt, assets) {
    const kasey = scene.kasey
    if (!kasey.job && kasey.queue.length) beginJob(scene, assets)
    if (kasey.job && kasey.job.phase === 'give' && scene.t >= kasey.job.until) {
      if (kasey.job.to !== 'visitor') release(scene, kasey.job)
      if (kasey.queue.length) beginJob(scene, assets)
      else {
        kasey.job = { phase: 'back' }
        startWalk(kasey, layout.stations.kasey.seat, assets)
      }
    }
    if (!kasey.path) return
    const ended = walk(kasey, SPEED * dt / 1000, () => kasey.job.phase === 'back' && kasey.queue.length > 0)
    if (!ended) return
    if (kasey.job.phase === 'out') give(scene)
    else if (kasey.queue.length) beginJob(scene, assets)
    else {
      kasey.job = null
      kasey.dir = 'down'
    }
  }

  const frameMs = { walk: 110, celebrate: 150, idle: 950, sit: 170 }
  function frameAt(assets, id, pose, dir, time, cadence = pose) {
    const name = pose === 'walk' ? 'walk_' + dir : pose
    const count = assets?.characters?.[id]?.animations?.[name]?.length || (pose === 'walk' ? 4 : 2)
    return Math.floor(time / frameMs[cadence]) % count
  }

  function stepVisitors(scene, snapshot, dt, reduced, assets) {
    const listed = new Map()
    let extra = 0
    for (const v of arr(snapshot.visitors)) {
      if (!v || typeof v !== 'object' || !str(v.runId)) continue
      if (validSlot(v.slot)) listed.set(v.runId, v)
      else extra++
    }
    scene.extraVisitors = extra
    for (const [runId, v] of listed) {
      let visitor = findVisitor(scene, runId)
      if (!visitor) {
        visitor = newVisitor(runId, v.slot, '')
        place(visitor, layout.hotdesk[v.slot])
        scene.visitors.push(visitor)
      }
      if (visitor.leaving || visitor.mode === 'leave' || visitor.slot !== v.slot) {
        // Listed again, or moved: the snapshot wins.
        visitor.leaving = false
        visitor.mode = 'stay'
        visitor.slot = v.slot
        place(visitor, layout.hotdesk[v.slot])
      }
      visitor.label = str(v.label)
      visitor.state = v.state === 'handed' ? 'handed' : 'working'
      const tool = v.tool && typeof v.tool === 'object' ? v.tool : null
      visitor.bubble = bubbleLine(tool && { tool: str(tool.short) || str(tool.name), detail: tool.detail }, visitor.state)
      visitor.alert = Boolean(v.alert)
    }
    // Gone from the snapshot with no 'leave' effect to play: remove without a walk.
    scene.visitors = scene.visitors.filter(v => listed.has(v.runId) || v.leaving || v.mode === 'leave')

    const distance = SPEED * dt / 1000
    const gone = new Set()
    for (const visitor of scene.visitors) {
      const cheering = visitor.cheerUntil > scene.t
      if (visitor.mode === 'enter' && walk(visitor, distance, () => visitor.leaving)) {
        visitor.mode = 'stay'
        visitor.dir = 'down'
      } else if (visitor.mode === 'stay' && visitor.leaving && !cheering) {
        visitor.mode = 'leave'
        visitor.bubble = null
        visitor.alert = false
        startWalk(visitor, layout.door, assets)
      } else if (visitor.mode === 'leave' && walk(visitor, distance)) gone.add(visitor)
      visitor.puff = visitor.puffUntil > scene.t ? 1 - (visitor.puffUntil - scene.t) / PUFF_MS : null
      visitor.pose = visitor.path ? 'walk' : cheering ? 'celebrate' : visitor.slot === 0 ? 'sit' : 'idle'
      if (!visitor.path) visitor.dir = 'down'
      visitor.frame = reduced ? 0 : frameAt(assets, 'visitor', visitor.pose, visitor.dir, scene.t)
    }
    scene.visitors = scene.visitors.filter(v => !gone.has(v)).sort((a, b) => a.slot - b.slot)
  }

  function deriveActors(scene, snapshot, reduced, assets) {
    const actors = {}
    arr(snapshot.actors).forEach((a, index) => {
      if (!a || typeof a !== 'object' || !isCrew(a.key) || own(actors, a.key)) return
      const status = STATUSES.includes(a.status) ? a.status : 'idle'
      const open = Math.max(int(a.count), status === 'idle' ? 0 : 1)
      // A run Kasey is still carrying the paper for is not shown yet.
      const pending = scene.pending[a.key] || []
      const runs = arr(a.runs)
      // Older demo snapshots may supply only a count.
      const waiting = runs.length ? runs.filter(r => pending.includes(r?.id)).length : pending.length
      const count = Math.max(0, open - waiting)
      const shown = count > 0 ? status : 'idle'
      const cheer = (scene.cheer[a.key] || 0) > scene.t
      const puffEnd = scene.puff[a.key] || 0
      const pose = cheer ? 'celebrate' : shown === 'idle' ? 'idle' : 'sit'
      const offset = pose === 'idle' ? index * 370 : pose === 'sit' ? index * 90 : 0
      const frozen = reduced || (!cheer && shown === 'lost')
      const frame = frozen ? 0
        : frameAt(assets, a.key, pose, 'down', scene.t + offset)
      actors[a.key] = {
        status: shown, count, pose, frame, dir: 'down',
        label: truncate(a.label, 18),
        paper: count > 0,
        bubble: cheer || shown === 'idle' ? null : bubbleLine(a.bubble, shown),
        badge: count >= 2 ? 'x' + count : null,
        helper: count >= 2,
        helperFrame: frozen ? 0 : frameAt(assets, 'visitor', 'sit', 'down', scene.t + offset, pose),
        alert: Boolean(a.alert),
        puff: puffEnd > scene.t ? 1 - (puffEnd - scene.t) / PUFF_MS : null
      }
    })
    for (const key of Object.keys(scene.cheer)) if (scene.cheer[key] <= scene.t) delete scene.cheer[key]
    for (const key of Object.keys(scene.puff)) if (scene.puff[key] <= scene.t) delete scene.puff[key]
    scene.actors = actors
  }

  function deriveKasey(scene, snapshot, reduced, assets) {
    const kasey = scene.kasey
    const data = snapshot.kasey && typeof snapshot.kasey === 'object' ? snapshot.kasey : {}
    const moving = Boolean(kasey.path)
    kasey.pose = moving ? 'walk' : 'idle'
    kasey.frame = reduced || (!moving && kasey.job) ? 0
      : frameAt(assets, 'kasey', kasey.pose, kasey.dir, scene.t)
    kasey.bubble = kasey.job ? null : kaseyBubble(data)
    kasey.alert = data.status === 'alert' || arr(data.sessions).some(s => s && typeof s === 'object' && s.alert)
  }

  // prev: the scene returned by the last call (null the first time). snapshot: the latest
  // section 5 snapshot. effects: effects to start now (from effectsCursor). dt: ms since the
  // last call. Returns a new scene; `prev` is not changed.
  function advance(prev, snapshot, effects, dt, reducedMotion, assets) {
    const scene = prev ? clone(prev) : initialScene()
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : {}
    const reduced = Boolean(reducedMotion)
    const elapsed = Number.isFinite(dt) && dt > 0 ? dt : 0
    scene.t += elapsed
    scene.sounds = []
    for (const effect of arr(effects)) applyEffect(scene, effect, reduced, assets)
    if (reduced) settle(scene)
    else stepKasey(scene, elapsed, assets)
    stepVisitors(scene, snap, elapsed, reduced, assets)
    scene.papers = scene.papers.filter(paper => scene.t < paper.t0 + paper.ms)
    for (const paper of scene.papers) {
      const k = (scene.t - paper.t0) / paper.ms
      paper.x = paper.x0 + (paper.x1 - paper.x0) * k
      paper.y = paper.y0 + (paper.y1 - paper.y0) * k - Math.sin(k * Math.PI) * 6
    }
    if (scene.kasey.path || scene.visitors.some(v => v.path)) sound(scene, 'footstep')
    deriveActors(scene, snap, reduced, assets)
    deriveKasey(scene, snap, reduced, assets)
    scene.bob = reduced ? 0 : [0, -1, -2, -1][Math.floor(scene.t / 160) % 4]
    return scene
  }

  return {
    TILE, EFFECT_TTL_MS, SPEED, GIVE_MS, CELEBRATE_MS, PUFF_MS, STEP_MS, MAX_WAITING, BUBBLE_CHARS, VISIBLE_SLOTS,
    layout, characterPosition, chairPositions, frameAt, effectsCursor, advance, initialScene, findPath, isBlocked, standTile, anchor,
    bubbleLine, kaseyBubble, truncate, isCrew
  }
})
