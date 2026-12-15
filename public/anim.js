// Pure animation model for the cottage: no DOM, no clock, no randomness.
// Browser: a classic script that defines `CrewAnim`. Node: `require('../public/anim.js')`.
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.CrewAnim = api
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const TILE = 16, COLS = 25, ROWS = 17, FLOOR_TOP = 3
  const WIDTH = COLS * TILE, HEIGHT = ROWS * TILE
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
  //
  //      0         5         10        15        20      24
  //   0  ~ ~ ~ ~ ~ ~ ~ ~ wall: windows, boards ~ ~ ~ ~ ~ ~ ~
  //   2  ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ O ~ ~ ~ ~ ~ ~      O the door
  //   3  p . . . . . . . . . . . . . . . r r . u . . . . p      p plants; r coat rack, u umbrella stand
  //   4  . . = = = . . . . . . = = = . . . . . . = = = . .      desks: builder, writer, researcher
  //   5  . . . @ . . . . . . . . @ . . . . . . . . @ . . .      @ the seat at each desk
  //   6  . . . . . . . . . . . . . . . . . . . . . . . . .
  //   7  p . . . . . . . . . . . . . . . . . . . . . . c c      c the cat's bed
  //   8  . . . . . . . . . 1 . . 2 . . 3 . . . . . . . . .      far side: 1 builder, 2 writer, 3 researcher
  //   9  l . = = = . . . # # # # # # # # # . . . = = = . l      desks: artist, deep researcher; l lamps
  //  10  . . . @ . . . 4 # # # # # # # # # 5 . . . @ . . .      4 artist, 5 deep researcher; # the table
  //  11  . . . . . . . . # # # # K # # # # . . . . . . . .      K Kasey, in the hole
  //  12  s s . . . . . d # 6 # # G # # 7 # . . . . . . b t      6 composer, 7 codex, G the gate; d dog,
  //  13  . . . . . . . . . . v v x v v . . . . . . . . . .        s shoji, b bonsai, t tea; x exit, v waiting
  //  14  . . = = = . . . . . . = = = . . . . . . = = = . .      desks: composer, hot desk, codex
  //  15  . . . @ . . . . . . v . @ . v . v l . . . @ . . p      v beside the hot desk: standing visitors
  //  16  p . . . . . . . . . . . . . . . . . . . . . . . .
  const layout = {
    cols: COLS, rows: ROWS, width: WIDTH, height: HEIGHT,
    door: [18, 2],
    // The eight desks. Each crew member's desk lies beyond its side of the meeting table.
    stations: {
      builder:           { desk: [3, 4], seat: [3, 5] },
      writer:            { desk: [12, 4], seat: [12, 5] },
      researcher:        { desk: [21, 4], seat: [21, 5] },
      artist:            { desk: [3, 9], seat: [3, 10] },
      'deep-researcher': { desk: [21, 9], seat: [21, 10] },
      composer:          { desk: [3, 14], seat: [3, 15] },
      visitor:           { desk: [12, 14], seat: [12, 15] },
      codex:             { desk: [21, 14], seat: [21, 15] }
    },
    // The octagon meeting table. `x`, `y`, `w`, `h` place its art in logical pixels; rows above
    // `split` are drawn behind Kasey and the rest in front. `gate` places the flap's own art.
    // Kasey's home is the hole; he leaves through the gate tile to the exit tile.
    table: {
      x: 128, y: 134, w: 144, h: 72, split: 46,
      gate: { x: 188, y: 180, w: 24, h: 26 },
      tiles: { cols: [8, 16], rows: [9, 12] },
      home: [12, 11], gateTile: [12, 12], exit: [12, 13],
      // One side each: the tile under the feet, the way they face, and a pixel nudge to the rim.
      sides: {
        builder:           { tile: [9, 8], dir: 'down', nudge: [1, 3] },
        writer:            { tile: [12, 8], dir: 'down', nudge: [0, 1] },
        researcher:        { tile: [15, 8], dir: 'down', nudge: [-1, 3] },
        artist:            { tile: [7, 10], dir: 'right', nudge: [0, 0] },
        'deep-researcher': { tile: [17, 10], dir: 'left', nudge: [0, 0] },
        composer:          { tile: [9, 12], dir: 'up', nudge: [-1, 1] },
        codex:             { tile: [15, 12], dir: 'up', nudge: [1, 1] }
      },
      // Visitors wait outside the gate, by slot, until Kasey has handed their work over.
      waiting: [[11, 13], [13, 13], [10, 13], [14, 13]]
    },
    // Slot 0 sits at the hot desk; 1 to 3 stand beside it.
    hotdesk: [[12, 15], [14, 15], [10, 15], [16, 15]],
    hotdeskStand: [11, 15],
    // Wall art, logical top-left pixels.
    wall: { windows: [18, 328], chalkboard: { x: 70, y: 5 }, corkboard: { x: 166, y: 6 } },
    rug: { x: 200, y: 176 },                        // its middle; the art is centred on it
    // Floor decor: [x, y] is the middle of the base in logical pixels.
    plants: [[9, 60], [390, 60], [9, 124], [390, 252], [9, 268]],
    lamps: [[8, 156], [392, 156], [280, 252]],
    cat: { x: 372, y: 119 },
    // Optional art uses logical top-left pixels. Only the base occupies floor tiles.
    optional: {
      lantern: { x: 249, y: 3 },
      scroll: { x: 0, y: 0 },
      shoji: { x: 0, y: 168, base: [[0, 12], [1, 12]] },
      bonsai: { x: 368, y: 180, base: [[23, 12]] },
      tea_set: { x: 384, y: 186, base: [[24, 12]] },
      coat_rack: { x: 264, y: 26, base: [[16, 3], [17, 3]] },
      umbrella_stand: { x: 311, y: 44, base: [[19, 3]] },
      dog: { x: 106, y: 190, base: [[7, 12]] }
    },
    // Tiles under the plants, the lamps and the cat bed.
    decor: [[0, 3], [24, 3], [0, 7], [24, 15], [0, 16], [0, 9], [24, 9], [17, 15], [23, 7], [24, 7]]
  }

  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
  const arr = value => Array.isArray(value) ? value : []
  const str = value => typeof value === 'string' ? value : ''
  const int = value => Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
  const isCrew = key => typeof key === 'string' && own(layout.table.sides, key)
  const validSlot = slot => Number.isInteger(slot) && slot >= 0 && slot < VISIBLE_SLOTS
  const same = (a, b) => a[0] === b[0] && a[1] === b[1]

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

  // ---- Page size ----

  // CSS size of the room for the width left beside the panel, and optionally the height left
  // under the header: the largest whole multiple of the logical room that fits both, or the
  // room scaled down to the width when not even one fits (a phone).
  function roomSize(space, tall) {
    const room = Number.isFinite(space) ? space : WIDTH
    if (room >= WIDTH) {
      const high = Number.isFinite(tall) ? Math.floor(tall / HEIGHT) : Infinity
      const scale = Math.max(1, Math.min(Math.floor(room / WIDTH), high))
      return { width: WIDTH * scale, height: HEIGHT * scale }
    }
    const width = Math.max(160, Math.floor(room))
    return { width, height: Math.round(width * HEIGHT / WIDTH) }
  }

  // ---- Floor plan ----

  // Keep depth tied to the floor even when the sprite sits higher.
  function characterPosition(x, y, pose) {
    return { x, y: y - (pose === 'sit' ? 15 : 13), z: y + 11 }
  }

  // One chair per desk. Kasey stands in the table and has none.
  function chairPositions(scene, scale = 1) {
    return Object.entries(layout.stations).map(([id, station]) => {
      let seated = scene.actors[id]?.pose === 'sit'
      if (id === 'visitor') seated = scene.visitors.some(v => v.slot === 0 && v.pose === 'sit')
      const [c, row] = station.seat
      const y = row * TILE
      // Offset the three-quarter back to the left and expose the legs below the sit cell.
      if (seated && scale === 2) return { x: c * TILE - 2, y: y - 4, z: y + 9 }
      return { x: c * TILE, y: y - (seated ? 5 : 7), z: y + 9 }
    })
  }

  const blocked = new Set()
  for (const station of Object.values(layout.stations)) {
    for (let c = station.desk[0] - 1; c <= station.desk[0] + 1; c++) blocked.add(c + ',' + station.desk[1])
    blocked.add(station.seat.join())
  }
  // The table is solid except for the hole Kasey stands in and the gate he leaves by.
  for (let r = layout.table.tiles.rows[0]; r <= layout.table.tiles.rows[1]; r++) {
    for (let c = layout.table.tiles.cols[0]; c <= layout.table.tiles.cols[1]; c++) blocked.add(c + ',' + r)
  }
  blocked.delete(layout.table.home.join())
  blocked.delete(layout.table.gateTile.join())
  // Nobody walks through a place at the table, taken or not.
  for (const side of Object.values(layout.table.sides)) blocked.add(side.tile.join())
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
  // Of the shortest ways it takes long straight stretches, not a staircase of turns.
  const steps = [[0, -1], [-1, 0], [1, 0], [0, 1]]
  function findPath(from, to, assets) {
    const start = from.join()
    if (start === to.join()) return [from.slice()]
    // Distance to the goal from every tile that can be walked on the way.
    const far = new Map([[to.join(), 0]])
    const queue = [to]
    for (let head = 0; head < queue.length && !far.has(start); head++) {
      const [c, r] = queue[head]
      for (const [dc, dr] of steps) {
        const next = [c + dc, r + dr], key = next.join()
        if (far.has(key) || !onFloor(next[0], next[1])) continue
        if (key !== start && isBlocked(...next, assets)) continue
        far.set(key, far.get(queue[head].join()) + 1)
        queue.push(next)
      }
    }
    if (!far.has(start)) return [from.slice(), to.slice()]
    // How many tiles in a row lead closer to the goal in this direction.
    const stretch = ([c, r], [dc, dr]) => {
      let n = 0
      while (far.get((c + dc * (n + 1)) + ',' + (r + dr * (n + 1))) === far.get(c + ',' + r) - n - 1) n++
      return n
    }
    const path = [from.slice()]
    let at = from, heading = null
    while (far.get(at.join()) > 0) {
      if (!heading || !stretch(at, heading)) {
        heading = steps.reduce((best, step) => stretch(at, step) > stretch(at, best) ? step : best)
      }
      at = [at[0] + heading[0], at[1] + heading[1]]
      path.push(at)
    }
    return path
  }

  // Where Kasey stands to hand a paper to the actor at this desk.
  function standTile(key) {
    if (key === 'visitor') return layout.hotdeskStand.slice()
    const [c, r] = layout.stations[key].seat
    return [c + (c < COLS / 2 ? 1 : -1), r]
  }

  // 'home', 'gate', 'exit', 'door', 'seat:<desk>', 'table:<actor>', 'desk:<actor>',
  // 'hotdesk:<slot>', 'wait:<slot>' -> tile, or null.
  function anchor(name) {
    const [kind, id] = str(name).split(':')
    if (kind === 'door') return layout.door.slice()
    if (kind === 'home') return layout.table.home.slice()
    if (kind === 'gate') return layout.table.gateTile.slice()
    if (kind === 'exit') return layout.table.exit.slice()
    if (kind === 'seat' && own(layout.stations, id)) return layout.stations[id].seat.slice()
    if (kind === 'table' && isCrew(id)) return layout.table.sides[id].tile.slice()
    if (kind === 'desk' && isCrew(id)) return standTile(id)
    if (kind === 'hotdesk' && validSlot(Number(id))) return layout.hotdesk[Number(id)].slice()
    if (kind === 'wait' && validSlot(Number(id))) return layout.table.waiting[Number(id)].slice()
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

  // ---- Chalkboard ----

  // Three by five lettering, one pixel apart.
  const textWidth = text => Math.max(0, Array.from(String(text)).length * 4 - 1)
  const GLYPH_H = 5

  // Today's counts in chalk: one letter per desk, X for Codex and V for visitors.
  const boardLetters = [
    ['builder', 'B'], ['writer', 'W'], ['researcher', 'R'], ['deep-researcher', 'D'],
    ['artist', 'A'], ['composer', 'C'], ['codex', 'X'], ['visitor', 'V']
  ]
  const BOARD_MOST = 999
  // The plain slate inside each chalkboard footprint (logical pixels from its top left). The
  // 53x32 one is measured from the first scale-2 art, whose chalk tray starts below row 25.
  const boardSlates = {
    '88x34': { x: 3, y: 3, w: 82, h: 24 },
    '53x32': { x: 3, y: 3, w: 47, h: 22 }
  }
  const whole = (value, most) => Number.isFinite(value) ? Math.max(0, Math.min(most, Math.floor(value))) : 0

  // Roomiest first. `head` is the space under the heading (a rule is drawn when it is 3 or more).
  const boardSpacing = [
    { letter: 2, col: 4, row: 2, head: 5 }, { letter: 2, col: 3, row: 1, head: 3 },
    { letter: 1, col: 2, row: 1, head: 3 }, { letter: 1, col: 2, row: 1, head: 1 }
  ]
  // With a heading the total sits beside "Today"; without one it becomes a cell of its own.
  const boardGrids = [
    { heading: true, cols: 4, rows: 2 }, { heading: true, cols: 3, rows: 3 }, { heading: true, cols: 2, rows: 4 },
    { heading: false, cols: 3, rows: 3 }, { heading: false, cols: 5, rows: 2 }
  ]

  function boardFit(cells, total, grid, gap, width, height) {
    const list = grid.heading ? cells : [{ key: 'total', letter: 'T', text: total }].concat(cells)
    // Each column is as wide as its widest cell, so one long count does not cost every column.
    const wide = Array.from({ length: grid.cols }, (_, col) => Math.max(0, ...list
      .filter((cell, i) => i % grid.cols === col).map(cell => 3 + gap.letter + textWidth(cell.text))))
    const used = wide.reduce((sum, w) => sum + w, 0)
    const top = grid.heading ? GLYPH_H + gap.head : 0
    if (used + (grid.cols - 1) * gap.col > width) return null
    if (top + grid.rows * GLYPH_H + (grid.rows - 1) * gap.row > height) return null
    if (grid.heading && textWidth('Today') + 4 + textWidth(total) > width) return null
    // Columns spread over the whole width; rows keep their gap, opened up to 3 when there is room.
    const between = grid.cols > 1 ? Math.floor((width - used) / (grid.cols - 1)) : 0
    const left = wide.map((w, col) => wide.slice(0, col).reduce((sum, w) => sum + w, 0) + col * between)
    const spare = height - top - grid.rows * GLYPH_H
    const row = grid.rows > 1 ? Math.min(3, Math.floor(spare / (grid.rows - 1))) : 0
    const items = []
    let rule = null
    if (grid.heading) {
      items.push({ kind: 'heading', text: 'Today', x: 0, y: 0 })
      items.push({ kind: 'total', text: total, x: width - textWidth(total), y: 0 })
      if (gap.head >= 3) rule = { x: 0, y: GLYPH_H + Math.floor(gap.head / 2), w: width }
    }
    list.forEach((cell, i) => {
      const x = left[i % grid.cols], y = top + Math.floor(i / grid.cols) * (GLYPH_H + row)
      items.push({ kind: 'letter', key: cell.key, text: cell.letter, x, y })
      items.push({ kind: cell.key === 'total' ? 'total' : cell.text === '-' ? 'none' : 'count',
                   text: cell.text, x: x + 3 + gap.letter, y })
    })
    return { items, rule }
  }

  // Where every piece of chalk writing goes, for a slate rectangle and a snapshot board.
  // Returns { scale, items: [{ kind, key?, text, x, y }], rule } in the slate's own pixels;
  // each letter is 3 by 5 times `scale`. Nothing is ever placed outside the rectangle: the
  // layout gives up the roomy spacing, then the heading, then writes at half size.
  function boardLayout(slate, board) {
    const data = board && typeof board === 'object' ? board : {}
    const counts = new Map()
    for (const row of arr(data.rows)) {
      if (row && typeof row.actor === 'string') counts.set(row.actor, whole(row.count, BOARD_MOST))
    }
    const cells = boardLetters.map(([key, letter]) => ({ key, letter, text: counts.get(key) ? String(counts.get(key)) : '-' }))
    const total = String(whole(data.total, BOARD_MOST))
    const inner = { x: slate.x + 1, y: slate.y + 1, w: slate.w - 2, h: slate.h - 2 }
    for (const scale of [1, 0.5]) {
      for (const grid of boardGrids) {
        for (const gap of boardSpacing) {
          const fit = boardFit(cells, total, grid, gap, Math.floor(inner.w / scale), Math.floor(inner.h / scale))
          if (!fit) continue
          const move = item => Object.assign({}, item, { x: inner.x + item.x * scale, y: inner.y + item.y * scale })
          return { scale, items: fit.items.map(move),
                   rule: fit.rule && { x: inner.x + fit.rule.x * scale, y: inner.y + fit.rule.y * scale, w: fit.rule.w * scale } }
        }
      }
    }
    return { scale: 0.5, items: [], rule: null }
  }

  // ---- Scene ----

  const tilePx = tile => [tile[0] * TILE, tile[1] * TILE]

  function initialScene() {
    const [x, y] = tilePx(layout.table.home)
    return {
      t: 0,
      lastStep: -STEP_MS,
      sounds: [],               // [{ name, ok? }] emitted by the last advance
      kasey: { x, y, dir: 'down', pose: 'idle', frame: 0, moving: false, lean: [0, 0],
               path: null, i: 0, p: 0, job: null, queue: [], bubble: null, alert: false },
      gateOpen: false,          // the flap is up while Kasey is out of the hole
      pending: {},              // actor key -> run IDs for handoffs Kasey has not delivered yet
      cheer: {}, puff: {},      // actor key -> scene time the hop or the puff ends
      crew: {},                 // actor key -> where that crew member is and is walking to
      actors: {},               // actor key -> what to draw for it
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

  // A change of mind part way between two tiles: carry on if the new way leads on through the
  // next tile, else turn round on the spot. Never a jump.
  function redirect(walker, to, assets) {
    if (!walker.path || walker.i >= walker.path.length - 1 || walker.p <= 0) return startWalk(walker, to, assets)
    const a = walker.path[walker.i], b = walker.path[walker.i + 1]
    const rest = findPath(a, to, assets)
    if (rest.length > 1 && same(rest[1], b)) walker.path = rest
    else {
      walker.path = [b.slice()].concat(rest)
      walker.p = TILE - walker.p
    }
    walker.i = 0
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

  // mode: 'enter' door to the gate, 'wait' at the gate for Kasey, 'go' gate to the hot desk,
  // 'stay' at the hot desk, 'leave' back to the door.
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
          // No handing over to watch: the paper just appears, because the snapshot already shows it.
          sound(scene, 'handoff')
          break
        }
        const queue = scene.kasey.queue
        queue.push({ id: effect.id, to, runId, slot: validSlot(effect.slot) ? effect.slot : 0, phase: 'queued' })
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
        } else if (visitor.mode !== 'leave' && !visitor.leaving) break
        visitor.slot = effect.slot
        visitor.mode = 'enter'
        visitor.leaving = false
        startWalk(visitor, layout.table.waiting[effect.slot], assets)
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

  const frameMs = { walk: 110, celebrate: 150, idle: 950, sit: 170 }
  function frameAt(assets, id, pose, dir, time, cadence = pose) {
    const name = pose === 'walk' ? 'walk_' + dir : pose
    const count = assets?.characters?.[id]?.animations?.[name]?.length || (pose === 'walk' ? 4 : 2)
    return Math.floor(time / frameMs[cadence]) % count
  }

  // Idle art only faces the viewer. Standing any other way borrows the walk frame with the
  // feet together: the third of a cycle of four or six.
  function standFrame(assets, id, dir) {
    const count = assets?.characters?.[id]?.animations?.['walk_' + dir]?.length || 4
    return count > 2 ? 2 : 0
  }

  // { pose, frame } for someone standing still and facing `dir`.
  function standing(assets, id, dir, time, still) {
    if (dir !== 'down') return { pose: 'walk', frame: standFrame(assets, id, dir) }
    return { pose: 'idle', frame: still ? 0 : frameAt(assets, id, 'idle', 'down', time) }
  }

  // ---- The crew: at the table, at a desk, or on the way ----

  // What the snapshot says about each crew member, less the runs Kasey has yet to hand over.
  function crewDemand(scene, snapshot) {
    const demand = {}
    arr(snapshot.actors).forEach((a, index) => {
      if (!a || typeof a !== 'object' || !isCrew(a.key) || own(demand, a.key)) return
      const status = STATUSES.includes(a.status) ? a.status : 'idle'
      const open = Math.max(int(a.count), status === 'idle' ? 0 : 1)
      const pending = scene.pending[a.key] || []
      const runs = arr(a.runs)
      // Older demo snapshots may supply only a count.
      const waiting = runs.length ? runs.filter(r => pending.includes(r?.id)).length : pending.length
      const count = Math.max(0, open - waiting)
      demand[a.key] = { a, index, count, shown: count > 0 ? status : 'idle' }
    })
    return demand
  }

  function newMember(key, atDesk) {
    const member = { x: 0, y: 0, dir: 'down', path: null, i: 0, p: 0, at: atDesk ? 'desk' : 'table', lean: atDesk ? 0 : 1 }
    place(member, atDesk ? layout.stations[key].seat : layout.table.sides[key].tile)
    return member
  }

  // Someone first seen mid-task is already at the desk: only a change seen happening is walked.
  function seatCrew(scene, demand) {
    for (const key of Object.keys(scene.crew)) if (!own(demand, key)) delete scene.crew[key]
    for (const key of Object.keys(demand)) {
      const held = (scene.cheer[key] || 0) > scene.t || (scene.puff[key] || 0) > scene.t
      if (!own(scene.crew, key)) scene.crew[key] = newMember(key, demand[key].shown !== 'idle' || held)
    }
  }

  function stepCrew(scene, demand, dt, reduced, assets) {
    const distance = SPEED * dt / 1000
    for (const key of Object.keys(demand)) {
      const member = scene.crew[key]
      const busy = demand[key].shown !== 'idle'
      const seat = layout.stations[key].seat, side = layout.table.sides[key].tile
      if (reduced) {
        member.at = busy ? 'desk' : 'table'
        place(member, busy ? seat : side)
        member.lean = busy ? 0 : 1
        continue
      }
      // A hop or a puff is finished where it started before anyone walks on.
      const held = (scene.cheer[key] || 0) > scene.t || (scene.puff[key] || 0) > scene.t
      if (busy && (member.at === 'table' || member.at === 'toTable')) {
        member.at = 'toDesk'
        redirect(member, seat, assets)
      } else if (!busy && !held && (member.at === 'desk' || member.at === 'toDesk')) {
        member.at = 'toTable'
        redirect(member, side, assets)
      }
      if (member.path && !held && walk(member, distance)) member.at = member.at === 'toDesk' ? 'desk' : 'table'
      // Step up to the rim on arriving and back off it on leaving.
      member.lean = Math.max(0, Math.min(1, member.lean + (member.at === 'table' ? dt : -dt) / 150))
    }
  }

  function deriveActors(scene, demand, reduced, assets) {
    const actors = {}
    for (const key of Object.keys(demand)) {
      const { a, index, count, shown } = demand[key]
      const member = scene.crew[key]
      const side = layout.table.sides[key]
      const cheer = (scene.cheer[key] || 0) > scene.t
      const puffEnd = scene.puff[key] || 0
      const held = cheer || puffEnd > scene.t
      const atDesk = member.at === 'desk'
      const moving = Boolean(member.path) && !held
      const sitting = atDesk && shown !== 'idle' && !cheer
      const frozen = reduced || (!cheer && shown === 'lost')
      const offset = sitting ? index * 90 : index * 370
      let pose, frame, dir = 'down'
      if (cheer) {
        pose = 'celebrate'
        frame = reduced ? 0 : frameAt(assets, key, 'celebrate', 'down', scene.t)
      } else if (moving) {
        pose = 'walk'
        dir = member.dir
        frame = frameAt(assets, key, 'walk', dir, scene.t)
      } else if (sitting) {
        pose = 'sit'
        frame = frozen ? 0 : frameAt(assets, key, 'sit', 'down', scene.t + offset)
      } else {
        // At the table everyone faces the middle; stopped anywhere else, the way they were going.
        dir = member.at === 'table' ? side.dir : atDesk ? 'down' : member.dir
        ;({ pose, frame } = standing(assets, key, dir, scene.t + offset, reduced))
      }
      actors[key] = {
        status: shown, count, pose, frame, dir, moving,
        where: member.at,
        x: member.x + side.nudge[0] * member.lean, y: member.y + side.nudge[1] * member.lean,
        label: truncate(a.label, 18),
        // The paper lies on the desk once its owner sits down to it, and is carried there.
        paper: count > 0 && atDesk,
        carrying: count > 0 && member.at === 'toDesk',
        bubble: sitting ? bubbleLine(a.bubble, shown) : null,
        badge: atDesk && count >= 2 ? 'x' + count : null,
        helper: atDesk && count >= 2,
        helperFrame: frozen ? 0 : frameAt(assets, 'visitor', 'sit', 'down', scene.t + offset, sitting ? 'sit' : pose),
        alert: Boolean(a.alert),
        puff: puffEnd > scene.t ? 1 - (puffEnd - scene.t) / PUFF_MS : null
      }
    }
    for (const key of Object.keys(scene.cheer)) if (scene.cheer[key] <= scene.t) delete scene.cheer[key]
    for (const key of Object.keys(scene.puff)) if (scene.puff[key] <= scene.t) delete scene.puff[key]
    scene.actors = actors
  }

  // ---- Kasey ----

  const atHome = kasey => !kasey.path && same(tileOf(kasey), layout.table.home)
  const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' }

  // Can this handoff be made across the table? 'table': its target stands there now.
  // 'coming': on the way there. 'away': at a desk, so Kasey has to walk. 'gone': a visitor
  // that has left or was never let in, so there is nobody to hand anything to.
  function reach(scene, job) {
    if (job.to === 'visitor') {
      const visitor = findVisitor(scene, job.runId)
      if (!visitor || visitor.leaving || visitor.mode === 'leave') return 'gone'
      return visitor.mode === 'wait' ? 'table' : visitor.mode === 'enter' ? 'coming' : 'away'
    }
    const member = scene.crew[job.to]
    if (!member || member.at === 'table') return 'table'
    return member.at === 'toTable' ? 'coming' : 'away'
  }

  // The next job starts from the hole if it can be done over the table, else with a walk.
  function beginJob(scene, assets) {
    const kasey = scene.kasey
    // A paper for nobody is only heard.
    while (kasey.queue.length && reach(scene, kasey.queue[0]) === 'gone') {
      kasey.queue.shift()
      sound(scene, 'handoff')
    }
    if (!kasey.queue.length) return
    if (reach(scene, kasey.queue[0]) === 'away') {
      kasey.job = kasey.queue.shift()
      kasey.job.phase = 'out'
      startWalk(kasey, standTile(kasey.job.to), assets)
    } else if (atHome(kasey)) {
      kasey.job = kasey.queue.shift()
      kasey.job.phase = 'wait'
    } else if (!kasey.job) {
      kasey.job = { phase: 'back' }
      startWalk(kasey, layout.table.home, assets)
    }
  }

  function give(scene) {
    const kasey = scene.kasey, job = kasey.job
    const mine = tileOf(kasey)
    let target, spot
    job.across = job.phase === 'wait'
    if (job.across) {
      // Over the rim, into the hands of whoever stands at that side or at the gate.
      const visitor = job.to === 'visitor' ? findVisitor(scene, job.runId) : null
      const side = layout.table.sides[job.to]
      const [x, y] = visitor ? [visitor.x, visitor.y] : [side.tile[0] * TILE + side.nudge[0], side.tile[1] * TILE + side.nudge[1]]
      spot = [x + 5, y - 3]
      kasey.dir = visitor ? 'down' : opposite[side.dir]
      const far = Math.hypot(x - kasey.x, y - kasey.y) || 1
      job.lean = [(x - kasey.x) / far, (y - kasey.y) / far]
    } else {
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
    }
    job.phase = 'give'
    job.t0 = scene.t
    job.until = scene.t + GIVE_MS
    scene.papers.push({ x0: kasey.x + 5, y0: kasey.y - 3, x1: spot[0], y1: spot[1],
                        t0: scene.t, ms: GIVE_MS, x: kasey.x + 5, y: kasey.y - 3 })
    sound(scene, 'handoff')
  }

  // The paper has landed: the crew member may now show the run, the visitor may go and sit.
  function deliver(scene, job, assets) {
    if (job.to !== 'visitor') return release(scene, job)
    const visitor = findVisitor(scene, job.runId)
    if (visitor && visitor.mode === 'wait' && !visitor.leaving) {
      visitor.mode = 'go'
      startWalk(visitor, layout.hotdesk[visitor.slot], assets)
    }
  }

  function stepKasey(scene, dt, assets) {
    const kasey = scene.kasey
    if (kasey.job && kasey.job.phase === 'give' && scene.t >= kasey.job.until) {
      deliver(scene, kasey.job, assets)
      kasey.job = null
    }
    if (!kasey.job && kasey.queue.length) beginJob(scene, assets)
    if (!kasey.job) {
      if (atHome(kasey)) kasey.dir = 'down'
      else {
        kasey.job = { phase: 'back' }
        startWalk(kasey, layout.table.home, assets)
      }
    }
    if (kasey.job && kasey.job.phase === 'wait') {
      // He waits in the hole for someone on the way to the table; if they turn back, he follows.
      const state = reach(scene, kasey.job)
      if (state === 'table') give(scene)
      else if (state === 'away') {
        kasey.job.phase = 'out'
        startWalk(kasey, standTile(kasey.job.to), assets)
      } else if (state === 'gone') {
        kasey.job = null
        kasey.dir = 'down'
        sound(scene, 'handoff')
      } else kasey.dir = kasey.job.to === 'visitor' ? 'down' : opposite[layout.table.sides[kasey.job.to].dir]
    }
    if (!kasey.path) return
    // On the way home he turns round only for work that needs a walk anyway.
    const ended = walk(kasey, SPEED * dt / 1000, () =>
      kasey.job.phase === 'back' && kasey.queue.length > 0 && reach(scene, kasey.queue[0]) === 'away')
    if (!ended) return
    if (kasey.job.phase === 'out') give(scene)
    else {
      kasey.job = null
      kasey.dir = 'down'
      if (kasey.queue.length) beginJob(scene, assets)
    }
  }

  // Reduced motion: every transient sequence ends at once and the snapshot alone decides the scene.
  function settle(scene) {
    const kasey = scene.kasey
    kasey.queue = []
    kasey.job = null
    place(kasey, layout.table.home)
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

  // ---- Visitors ----

  // Is Kasey still going to hand this visitor its work at the gate?
  function awaited(scene, visitor) {
    const job = scene.kasey.job
    return Boolean(job && job.runId === visitor.runId && job.phase !== 'out') ||
      scene.kasey.queue.some(queued => queued.to === 'visitor' && queued.runId === visitor.runId)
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
      const { mode } = visitor
      if ((mode === 'enter' || mode === 'go') && walk(visitor, distance, () => visitor.leaving)) {
        visitor.mode = mode === 'enter' ? 'wait' : 'stay'
      } else if (mode === 'leave' && walk(visitor, distance)) gone.add(visitor)
      if (visitor.leaving && !cheering && (visitor.mode === 'wait' || visitor.mode === 'stay')) {
        visitor.mode = 'leave'
        visitor.bubble = null
        visitor.alert = false
        startWalk(visitor, layout.door, assets)
      } else if (visitor.mode === 'wait' && !awaited(scene, visitor)) {
        // Nothing to wait for (the handoff came from someone else, or was skipped).
        visitor.mode = 'go'
        startWalk(visitor, layout.hotdesk[visitor.slot], assets)
      }
      visitor.puff = visitor.puffUntil > scene.t ? 1 - (visitor.puffUntil - scene.t) / PUFF_MS : null
      const seated = visitor.mode === 'stay' && visitor.slot === 0
      if (visitor.path) {
        visitor.pose = 'walk'
        visitor.frame = frameAt(assets, 'visitor', 'walk', visitor.dir, scene.t)
      } else if (cheering || seated) {
        visitor.dir = 'down'
        visitor.pose = cheering ? 'celebrate' : 'sit'
        visitor.frame = reduced ? 0 : frameAt(assets, 'visitor', visitor.pose, 'down', scene.t)
      } else {
        // At the gate a visitor faces Kasey; beside the hot desk, the viewer.
        visitor.dir = visitor.mode === 'wait' ? 'up' : 'down'
        Object.assign(visitor, standing(assets, 'visitor', visitor.dir, scene.t, reduced))
      }
    }
    scene.visitors = scene.visitors.filter(v => !gone.has(v)).sort((a, b) => a.slot - b.slot)
  }

  function deriveKasey(scene, snapshot, reduced, assets) {
    const kasey = scene.kasey
    const data = snapshot.kasey && typeof snapshot.kasey === 'object' ? snapshot.kasey : {}
    const job = kasey.job
    kasey.moving = Boolean(kasey.path)
    if (kasey.moving) {
      kasey.pose = 'walk'
      kasey.frame = frameAt(assets, 'kasey', 'walk', kasey.dir, scene.t)
    } else Object.assign(kasey, standing(assets, 'kasey', kasey.dir, scene.t, reduced || Boolean(job)))
    // Handing over the table he leans a little toward that side, there and back.
    const k = job && job.phase === 'give' && job.across ? Math.sin(Math.PI * (scene.t - job.t0) / GIVE_MS) : 0
    kasey.lean = job && k > 0 ? [Math.round(job.lean[0] * 3 * k), Math.round(job.lean[1] * 3 * k)] : [0, 0]
    kasey.bubble = job ? null : kaseyBubble(data)
    kasey.alert = data.status === 'alert' || arr(data.sessions).some(s => s && typeof s === 'object' && s.alert)
    scene.gateOpen = kasey.x !== layout.table.home[0] * TILE || kasey.y !== layout.table.home[1] * TILE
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
    seatCrew(scene, crewDemand(scene, snap))
    if (reduced) settle(scene)
    else stepKasey(scene, elapsed, assets)
    stepVisitors(scene, snap, elapsed, reduced, assets)
    scene.papers = scene.papers.filter(paper => scene.t < paper.t0 + paper.ms)
    for (const paper of scene.papers) {
      const k = (scene.t - paper.t0) / paper.ms
      paper.x = paper.x0 + (paper.x1 - paper.x0) * k
      paper.y = paper.y0 + (paper.y1 - paper.y0) * k - Math.sin(k * Math.PI) * 6
    }
    // Kasey may just have handed a paper over: what each crew member shows is worked out after him.
    const demand = crewDemand(scene, snap)
    stepCrew(scene, demand, elapsed, reduced, assets)
    deriveActors(scene, demand, reduced, assets)
    deriveKasey(scene, snap, reduced, assets)
    if (scene.kasey.path || scene.visitors.some(v => v.path) || Object.values(scene.actors).some(a => a.moving)) {
      sound(scene, 'footstep')
    }
    scene.bob = reduced ? 0 : [0, -1, -2, -1][Math.floor(scene.t / 160) % 4]
    return scene
  }

  return {
    TILE, COLS, ROWS, WIDTH, HEIGHT, EFFECT_TTL_MS, SPEED, GIVE_MS, CELEBRATE_MS, PUFF_MS, STEP_MS, MAX_WAITING,
    BUBBLE_CHARS, VISIBLE_SLOTS, layout, roomSize, characterPosition, chairPositions, frameAt, standFrame,
    effectsCursor, advance, initialScene, findPath, isBlocked, standTile, anchor, bubbleLine, kaseyBubble, truncate,
    isCrew, textWidth, boardLetters, boardSlates, boardLayout
  }
})
