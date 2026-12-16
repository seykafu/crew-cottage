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
    // `ear` and `seam` place the cat's little movements on its art (see Whimsy): the tip of an
    // ear as [x, y] from the frame's top left, and the row its body stretches at.
    cat: { x: 372, y: 119, ear: [12, 0], seam: 8 },
    // Optional art uses logical top-left pixels. Only the base occupies floor tiles.
    optional: {
      lantern: { x: 249, y: 3 },
      scroll: { x: 0, y: 0 },
      shoji: { x: 0, y: 168, base: [[0, 12], [1, 12]] },
      bonsai: { x: 368, y: 180, base: [[23, 12]] },
      tea_set: { x: 384, y: 186, base: [[24, 12]] },
      coat_rack: { x: 264, y: 26, base: [[16, 3], [17, 3]] },
      umbrella_stand: { x: 311, y: 44, base: [[19, 3]] },
      // `tail` and `seam` are measured from the first dog art: the tail as [x, y, w, h] from
      // the frame's top left, and the row above which the dog lifts its head.
      dog: { x: 106, y: 190, base: [[7, 12]], tail: [1, 12, 6, 5], seam: 9, tongue: [15, 11] }
    },
    // Tiles under the plants, the lamps and the cat bed.
    decor: [[0, 3], [24, 3], [0, 7], [24, 15], [0, 16], [0, 9], [24, 9], [17, 15], [23, 7], [24, 7]],
    // Where the pets live and where Khione likes to go (see "Pets on the move"). `home` is the
    // tile each sets out from; a window spot is the floor under it, beside the desk named.
    pets: {
      cat: { home: [23, 7], rug: [17, 12], windows: [{ tile: [2, 3], desk: 'builder' }, { tile: [21, 3], desk: 'researcher' }] },
      dog: { home: [7, 12] }
    }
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
  // `first` marks the first snapshot of a connection: the page has just loaded, or it slept, or
  // the stream dropped and came back. Whatever that snapshot holds happened while nobody was
  // watching, however recently, so the cursor moves past it and nothing is played.
  function effectsCursor(cursor, snapshot, ttl, first) {
    const limit = typeof ttl === 'number' ? ttl : EFFECT_TTL_MS
    const snap = snapshot && typeof snapshot === 'object' ? snapshot : {}
    const effects = arr(snap.effects).filter(e => e && typeof e === 'object' && Number.isFinite(e.id))
    const newest = effects.reduce((most, e) => Math.max(most, e.id), 0)
    const epoch = snap.epoch === undefined ? null : snap.epoch
    if (!cursor || cursor.epoch !== epoch) return { cursor: { epoch, lastEffectId: newest }, play: [] }
    const now = Number.isFinite(snap.now) ? snap.now : NaN
    const play = first ? [] : effects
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
    return route(from, to, (c, r) => isBlocked(c, r, assets)) || [from.slice(), to.slice()]
  }
  // The same for any rule `shut(c, r)` about which tiles are closed. null when there is no way.
  function route(from, to, shut) {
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
        if (key !== start && shut(next[0], next[1])) continue
        far.set(key, far.get(queue[head].join()) + 1)
        queue.push(next)
      }
    }
    if (!far.has(start)) return null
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
               path: null, i: 0, p: 0, job: null, queue: [], bubble: null, alert: false,
               idleSince: null, gag: null, tweak: null },
      gateOpen: false,          // the flap is up while Kasey is out of the hole
      pending: {},              // actor key -> run IDs for handoffs Kasey has not delivered yet
      cheer: {}, puff: {},      // actor key -> scene time the hop or the puff ends
      crew: {},                 // actor key -> where that crew member is and is walking to
      actors: {},               // actor key -> what to draw for it
      visitors: [],
      extraVisitors: 0,
      papers: [],
      bob: 0,
      // Whimsy (see below). All of it stays empty with reduced motion or a calm room.
      parents: {},              // run ID -> the crew member who handed that run on and waits for it
      greet: null,              // { a, b, t0, until }: two neighbours waving as one comes back
      pets: { cat: { ear: false, tall: false }, dog: { wag: false, up: false, until: 0 } },
      particles: [],            // [{ kind, x, y, v, who }], never more than MAX_PARTICLES
      roam: newRoam()           // where the cat and the dog are and what they are up to (see "Pets on the move")
    }
  }

  // Both pets at home. The first block of each is a walker like any person's (`x`, `y` is the
  // corner of the floor tile under it); the last is what the renderer draws, worked out anew
  // every step: `ax`, `ay` the middle of the feet in whole pixels, `z` the depth.
  function newRoam() {
    const pet = (who, more) => {
      const [c, r] = layout.pets[who].home
      return Object.assign({
        x: c * TILE, y: r * TILE, dir: 'down', path: null, i: 0, p: 0,
        mode: 'home', since: 0, petAt: null
      }, more, {
        home: true, pose: 'sit', frame: 0, ax: c * TILE + 8, ay: r * TILE + 12, z: r * TILE + 12, happy: false, doing: 'home'
      })
    }
    return {
      // mode: 'home', 'walk', 'up' on to a desk, 'stay', 'down' again. `trip` is the outing she
      // is on, `spot` where she is or is bound for, `done` the last five-minute cycle dealt with.
      cat: pet('cat', { trip: null, spot: null, until: 0, done: -1, cue: null, cues: 0, blink: false, asleep: false, on: null }),
      // mode: 'home', 'follow' (`lead`: 'kasey', 'visitor:<run>' or 'crew:<key>'), 'greet', 'back'.
      dog: pet('dog', { lead: null, trail: [], heel: false, trot: false, sitAt: null, until: null, out: 0, freeAt: 0, n: 0, seen: {}, with: null }),
      since: {}                 // actor key -> scene time since which it has sat working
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
             bubble: null, alert: false, tooling: false, phase: null, tweak: null, thought: null }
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
      // The two below never come from the server: the page makes them itself.
      case 'pet':               // a click, a tap or the panel's button: { t: 'pet', who: 'cat' | 'dog' }
        if (effect.who === 'cat' || effect.who === 'dog') scene.roam[effect.who].petAt = scene.t
        break
      case 'stroll':            // the demo sends Khione out: { t: 'stroll', who: 'cat', stay? }
        if (effect.who === 'cat' && !reduced) {
          scene.roam.cat.cue = { stay: Number.isFinite(effect.stay) ? Math.max(5000, Math.min(60000, effect.stay)) : CUE_STAY_MS }
        }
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
    const member = { x: 0, y: 0, dir: 'down', path: null, i: 0, p: 0, at: atDesk ? 'desk' : 'table', lean: atDesk ? 0 : 1,
                     idleSince: null, was: null, back: false, tool: '', ahaAt: null }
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
    const waiting = new Set(Object.values(scene.parents))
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
        puff: puffEnd > scene.t ? 1 - (puffEnd - scene.t) / PUFF_MS : null,
        // What the work at the desk looks like, and the whimsy drawn with it (filled in later).
        phase: sitting ? workPhase(shown, a.bubble, waiting.has(key)) : null,
        gag: null, tweak: null, thought: null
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
      visitor.tooling = Boolean(tool && (str(tool.short) || str(tool.name)))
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

  // ---- Whimsy ----
  //
  // Small bits of life: a gag now and then for whoever stands about with nothing to do, and a
  // livelier desk for whoever is working. WHAT plays and WHEN is decided here, from the scene
  // time and the performer's name alone (hashed, never random), so a given moment always looks
  // the same and can be tested. The renderer draws `gag`, `tweak`, `thought`, `scene.pets` and
  // `scene.particles` and decides nothing. With reduced motion or in a calm room (the page's
  // `?calm=1`) none of it happens and the scene is exactly what it was before whimsy existed.

  const GAG_SLOT_MS = 3000      // every gag starts and ends inside one slot of this length
  const GAG_CYCLE = 13          // slots: each performer is down for one gag per cycle (39 s) ...
  const GAG_SPREAD = 7          // ... in one of its first seven slots, so 21 to 57 s apart
  const MAX_GAGS = 2            // gags in one slot, so never more than two at once
  const MAX_PARTICLES = 60
  const WAVE_MS = 1200
  const AHA_MS = 600            // the sparkle when a tool finishes ...
  const AHA_REST_MS = 2500      // ... which then keeps quiet this long
  const CONFETTI = 14

  // How long each gag lasts: 1 to 3 seconds.
  const gagMs = {
    hop: 1000, stretch: 1800, look: 1600, spin: 1600, nod: 3000, tap: 2000,
    wrench: 2400, tinker: 1800, scribble: 2400, toss: 1500, polish: 2600, pageflip: 2400,
    orbit: 3000, constellation: 2800, flick: 1800, stroke: 2200, beat: 2800, conduct: 2400,
    blink: 2000, steam: 1800, boot: 1500, clipboard: 2200, survey: 2400,
    ear: 1200, purr: 3000, wag: 2400, perk: 1800, snooze: 3000
  }
  // Who can do what. The first and third of each list are that character's own; the rest are
  // shared. Every list has at least three, which `pick` relies on.
  const repertoire = {
    kasey: ['clipboard', 'stretch', 'survey'],
    builder: ['wrench', 'hop', 'tinker', 'look', 'tap'],
    writer: ['scribble', 'look', 'toss', 'nod', 'stretch'],
    researcher: ['polish', 'tap', 'pageflip', 'look', 'nod'],
    'deep-researcher': ['orbit', 'look', 'constellation', 'spin', 'nod'],
    artist: ['flick', 'spin', 'stroke', 'hop', 'look'],
    composer: ['beat', 'look', 'conduct', 'hop', 'tap'],
    codex: ['blink', 'spin', 'steam', 'look', 'boot'],
    cat: ['ear', 'stretch', 'purr'],
    dog: ['wag', 'perk', 'snooze']
  }
  const performers = Object.keys(repertoire)
  // Round the table, side by side. The composer and Codex are neighbours across the gate.
  const ring = ['builder', 'writer', 'researcher', 'deep-researcher', 'codex', 'composer', 'artist']
  const turnOrder = ['down', 'left', 'up', 'right']

  function fnv(text) {
    let h = 0x811c9dc5
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
    return h >>> 0
  }
  // A well-stirred 32-bit number from up to three whole numbers.
  function mix(a, b = 0, c = 0) {
    let h = (a ^ Math.imul(b + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(c + 0x7f4a7c15, 0xc2b2ae35)) | 0
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
    return (h ^ (h >>> 16)) >>> 0
  }
  const gcd = (a, b) => b ? gcd(b, a % b) : a
  const seeds = {}
  for (const who of performers.concat('visitor')) seeds[who] = fnv('whimsy:' + who)

  // Which of its gags a performer plays in its cycle `k`: each one once before any comes round
  // again, in an order that changes from round to round and never plays one twice running.
  function pick(who, k) {
    const list = repertoire[who], n = list.length
    const round = Math.floor(k / n)
    let i = k - round * n
    const order = r => {
      const h = mix(seeds[who], r, 1)
      // A stride with no factor in common with n visits every gag once.
      let stride = 1 + (h >>> 8) % (n - 1)
      while (gcd(stride, n) !== 1) stride--
      return [h % n, stride]
    }
    const [first, stride] = order(round)
    if (i < 2 && round > 0) {
      // If this round would open with the gag the last one closed on, its first two swap places.
      const [was, step] = order(round - 1)
      if ((was + (n - 1) * step) % n === first) i = 1 - i
    }
    return list[(first + i * stride) % n]
  }

  // The gag `who` is down for in this slot, before the cap: { who, name, start, ms } or null.
  function candidate(who, slot) {
    const seed = seeds[who]
    const turn = slot + seed % GAG_CYCLE
    const k = Math.floor(turn / GAG_CYCLE)
    if (turn % GAG_CYCLE !== mix(seed, k, 2) % GAG_SPREAD) return null
    const name = pick(who, k), ms = gagMs[name]
    // It starts a little way into its slot, so that two in one slot do not move as one.
    const late = mix(seed, k, 3) % (Math.floor((GAG_SLOT_MS - ms) / 100) + 1) * 100
    return { who, name, start: slot * GAG_SLOT_MS + late, ms }
  }

  // The gags playing at scene time `t`: [{ who, name, start, ms, at }], never more than MAX_GAGS.
  // Should more performers be down for one slot, the ones the slot's own draw favours play.
  function gagsAt(t) {
    if (!Number.isFinite(t) || t < 0) return []
    const slot = Math.floor(t / GAG_SLOT_MS)
    let list = []
    for (const who of performers) {
      const gag = candidate(who, slot)
      if (gag) list.push(gag)
    }
    if (list.length > MAX_GAGS) {
      list = list.sort((a, b) => mix(seeds[a.who], slot, 4) - mix(seeds[b.who], slot, 4)).slice(0, MAX_GAGS)
    }
    return list.filter(gag => t >= gag.start && t < gag.start + gag.ms).map(gag => Object.assign(gag, { at: t - gag.start }))
  }
  const gagFor = (who, t) => gagsAt(t).find(gag => gag.who === who) || null

  // What someone with a run open is doing, from the snapshot alone: 'handed' (the paper is on
  // the desk, not started), 'tool' (a tool is in flight), 'waiting' (no tool, and a run this
  // one handed on is still open) or 'thinking' (no tool). null for idle and for lost.
  function workPhase(status, bubble, waiting) {
    if (status === 'handed') return 'handed'
    if (status !== 'working') return null
    return str(bubble && bubble.tool) ? 'tool' : waiting ? 'waiting' : 'thinking'
  }

  // A run one crew member hands to another arrives as a handoff effect naming that member as
  // `from`. The ring of effects forgets, so the scene remembers for as long as the run is open.
  function trackParents(scene, snap) {
    const open = new Set()
    for (const a of arr(snap.actors)) for (const run of arr(a && a.runs)) if (run && str(run.id)) open.add(run.id)
    for (const v of arr(snap.visitors)) if (v && str(v.runId)) open.add(v.runId)
    for (const e of arr(snap.effects)) {
      if (e && e.t === 'handoff' && isCrew(e.from) && open.has(e.runId)) scene.parents[e.runId] = e.from
    }
    for (const id of Object.keys(scene.parents)) if (!open.has(id)) delete scene.parents[id]
  }

  // Is the page asked to be a still room? `search` is `location.search`.
  //
  // `?calm=1` switches every bit of whimsy off (idle gags, particles, thought bubbles, the pets'
  // little movements) for people who leave the cottage open all day and want it quiet. Walking,
  // handoffs and the celebration hop stay. The system's reduced-motion setting does the same
  // and stops the walking too.
  function calmRoom(search) {
    try {
      return new URLSearchParams(str(search)).get('calm') === '1'
    } catch {
      return false
    }
  }

  const arc = u => Math.sin(Math.PI * Math.max(0, Math.min(1, u)))      // 0 up to 1 and back, over u 0 to 1
  const tri = (t, period) => 1 - Math.abs(2 * (t % period) / period - 1) // the same, over and over

  // One mote every `every` ms, each alive for `life` ms, none begun after number `last`:
  // calls `each(number, age)` for the live ones.
  function stream(t, every, life, last, each) {
    if (t < 0) return
    const newest = Math.floor(t / every)
    for (let j = last == null ? newest : Math.min(newest, last); j >= 0; j--) {
      const age = t - j * every
      if (age >= life) break
      each(j, age)
    }
  }

  // Motes are whole logical pixels. `kind` names a tiny drawing in the renderer, `v` picks its
  // variant (a size, a colour, a frame) and `who` whose colours to use. Past the cap, none is added.
  function mote(scene, kind, x, y, v, who) {
    if (scene.particles.length >= MAX_PARTICLES) return
    scene.particles.push({ kind, x: Math.round(x), y: Math.round(y), v: v | 0, who })
  }
  const twinkle = age => [0, 1, 2, 1][Math.max(0, Math.min(3, Math.floor(age / 150)))]

  // Which way `key` turns to look at `other` across the table: never the way it faces already.
  function toward(key, other) {
    const mine = layout.table.sides[key], theirs = layout.table.sides[other].tile
    const dx = theirs[0] - mine.tile[0], dy = theirs[1] - mine.tile[1]
    const across = dx < 0 ? 'left' : 'right', along = dy < 0 ? 'up' : 'down'
    const first = Math.abs(dx) >= Math.abs(dy) ? across : along
    return first !== mine.dir ? first : first === across ? along : across
  }
  const neighbours = key => {
    const i = ring.indexOf(key)
    return [ring[(i + 1) % ring.length], ring[(i + ring.length - 1) % ring.length]]
  }

  const constellation = [[-3, 3], [3, -3], [11, -5], [17, 0]]

  // One moment of an idle gag. `X`, `Y` is the top left of the performer's 16 by 24 cell,
  // `facing` the way it stands. Fills in `tweak` and adds motes.
  function playGag(scene, gag, X, Y, facing, tweak) {
    const { who, name, at, ms } = gag
    const seed = seeds[who]
    const put = (kind, dx, dy, v) => mote(scene, kind, X + dx, Y + dy, v, who)
    switch (name) {
      // ---- Shared ----
      case 'hop':                 // crouch, spring, land
        if (at < 150 || (at >= 700 && at < 850)) tweak.squash = -1
        else if (at < 700) {
          tweak.lift = Math.round(4 * arc((at - 150) / 550))
          if (at < 330) tweak.squash = 1
        }
        break
      case 'stretch':             // up on the toes, hold, and sag back
        tweak.squash = at < 300 ? 1 : at < 1300 ? 2 : at < 1500 ? 1 : at < 1700 ? -1 : 0
        break
      case 'look':                // a glance at a neighbour
        if (at < ms - 300) tweak.dir = gag.toward
        break
      case 'spin':                // slowly all the way round
        if (at < 1400) tweak.dir = turnOrder[(turnOrder.indexOf(facing) + 1 + Math.floor(at / 350)) % 4]
        break
      case 'nod':                 // nods off, z z z, and starts awake
        if (at < 2200) {
          if (at >= 400) tweak.squash = -1
          stream(at - 400, 700, 1400, 1, (j, age) => put('z', 11 + age / 230 + j % 2, 1 - age / 140, age < 500 ? 0 : 1))
        } else if (at < 2700) {
          if (at < 2400) tweak.lift = 2
          put('bang', 7, -7)
        }
        break
      case 'tap':                 // a foot tapping
        if (Math.floor(at / 300) % 2 === 0) put('tap', 12, 21)
        break
      // ---- Builder ----
      case 'wrench':              // tosses a wrench, which turns in the air, and catches it
        if (at < 2000) put('wrench', 17, 11 - 9 * arc(at / 2000), Math.floor(at / 350) % 4)
        else put('star', 19, 13, twinkle(at - 2000))
        break
      case 'tinker':              // sparks off the tool belt
        stream(at, 250, 600, 4, (j, age) => {
          const side = j % 2 ? 1 : -1
          put('spark', 8 + side * (3 + age / 90), 15 - (5 + mix(seed, j, 5) % 3) * arc(age / 600), j % 2)
        })
        break
      // ---- Writer ----
      case 'scribble': {          // three lines on a pad, a pencil running along each
        put('pad', -12, 8)
        const line = Math.min(2, Math.floor(at / 600))
        for (let i = 0; i <= line; i++) {
          const writing = i === line && at < 1800
          const w = writing ? 1 + Math.min(4, Math.floor((at - i * 600) / 120)) : 5
          put('dash', -10, 10 + i * 2, w)
          if (writing) put('pencil', -10 + w, 9 + i * 2)
        }
        break
      }
      case 'toss':                // a crumpled page, over the shoulder
        if (at < 900) put('ball', 13 + 16 * at / 900, 13 - 11 * arc(at / 900) + at / 100)
        else if (at < 1200) put('ball', 29 + (at - 900) / 100, 22 - 3 * arc((at - 900) / 300))
        else put('ball', 32, 22)
        break
      // ---- Researcher ----
      case 'polish':              // a cloth over the glasses, then a glint
        if (at < 1800) put('cloth', 4 + 5 * tri(at, 700), 9)
        else put('star', 5, 9, twinkle((at - 1800) * 0.75))
        break
      case 'pageflip':            // leafs through a pocket book
        put('book', -10, 12, Math.floor(at / 400) % 3)
        break
      // ---- Deep researcher ----
      case 'orbit':               // a star and its tail, once round the head
        for (let i = 0; i < 2; i++) {
          const turn = 2 * Math.PI * at / ms - i * 0.7, cos = Math.cos(turn), sin = Math.sin(turn)
          // Out of sight while it passes behind the head.
          if (sin >= 0 || Math.abs(cos) >= 0.7) put('star', 8 + 11 * cos, 7 + 4 * sin, 1 - i)
        }
        break
      case 'constellation': {     // four stars come out one by one and join up
        const fading = at >= 2500
        constellation.forEach(([dx, dy], i) => {
          if (at < i * 400) return
          put('star', dx, dy, at - i * 400 < 200 || fading ? 0 : 1)
          const next = constellation[i + 1]
          if (next && !fading && at >= 1700 + i * 150) put('star', (dx + next[0]) / 2, (dy + next[1]) / 2, 0)
        })
        break
      }
      // ---- Artist ----
      case 'flick':               // paint flicked off the brush, which lands and stays a moment
        for (let j = 0; j < 5 && at < 1650; j++) {
          const age = at - j * 130
          if (age < 0) continue
          const u = Math.min(1, age / 500)
          put('blob', 2 - (7 + 3 * j) * u, 14 + (7 - j % 2) * u - 7 * arc(u), j % 4)
        }
        break
      case 'stroke':              // three bands of colour painted on the air
        for (let i = 0; i < 7 && i * 110 <= at && at < 1900; i++) {
          const top = 2 - Math.round(3 * arc(i / 6))
          for (let band = 0; band < 3; band++) put('dot', 15 + i, top + band, band)
        }
        break
      // ---- Composer ----
      case 'beat':                // knees to the beat, notes drifting off
        if (at < 2450 && Math.floor(at / 350) % 2 === 0) tweak.squash = -1
        stream(at - 200, 700, 1200, 2, (j, age) =>
          put('note', 13 + age / 150 + j % 2 * 2, 3 - age / 120 + Math.sin(age / 200), j % 2))
        break
      case 'conduct':             // a baton, and the note it draws out
        put('baton', 13, 9, [0, 1, 2, 1][Math.floor(at / 350) % 4])
        if (at >= 1050 && at < 2250) put('note', 18 + (at - 1050) / 200, 5 - (at - 1050) / 130, 0)
        break
      // ---- Codex ----
      case 'blink':               // the antenna lights up and sends
        if (Math.floor(at / 400) % 2 === 0) {
          put('light', 8, 2)
          if (at >= 800) {
            put('signal', 5, 1, 0)
            put('signal', 11, 1, 1)
          }
        }
        break
      case 'steam':               // lets off a little steam
        stream(at, 300, 900, 2, (j, age) => {
          const side = j % 2 ? 1 : -1
          put('steam', (side < 0 ? 1 : 14) + side * age / 300, 9 - age / 110, Math.min(2, Math.floor(age / 300)))
        })
        break
      case 'boot':                // a line of light runs down it, then the antenna comes on
        if (at < 1200) tweak.scan = Math.floor(at / 50)
        else put('light', 8, 2)
        break
      // ---- Kasey ----
      case 'clipboard':           // ticks three things off
        stream(at, 600, 800, 2, (j, age) => put('tick', 13 + j % 2, 14 - age / 160))
        break
      case 'survey':              // looks round the table
        if (at < 1800) tweak.dir = ['left', 'up', 'right'][Math.floor(at / 600)]
        break
      // ---- Two neighbours, as one comes back from a desk ----
      case 'wave': {
        tweak.dir = gag.toward
        const hop = at >= 200 && at < 500 ? at - 200 : at >= 600 && at < 900 ? at - 600 : -1
        if (hop >= 0) tweak.lift = Math.round(2 * arc(hop / 300))
        const right = gag.toward === 'right' || (gag.toward !== 'left' && gag.right)
        put('wave', right ? 16 : -3, 4, Math.floor(at / 300) % 2 + (right ? 2 : 0))
        break
      }
    }
  }

  // Khione closes her eyes for the last 450 ms of each eight seconds of scene time.
  function catBlink(time, reducedMotion, calm) {
    return !reducedMotion && !calm && time % 8000 >= 7550
  }

  // The cat's and the dog's gags: a flag for the renderer, or motes.
  function playPet(scene, gag) {
    const { who, name, at } = gag
    const { cat, dog } = scene.pets
    const z = (x, y) => stream(at, 800, 1400, 1, (j, age) => mote(scene, 'z', x + age / 250 + j % 2, y - age / 160, age < 500 ? 0 : 1, who))
    switch (name) {
      case 'ear': cat.ear = at < 250 || (at >= 500 && at < 750); break         // flicks an ear, twice
      case 'stretch': cat.tall = at >= 300 && at < 1500; break                  // arches its back
      case 'purr': z(layout.cat.x + 8, layout.cat.y - 6); break
      case 'wag': dog.wag = Math.floor(at / 350) % 2 === 0; break
      case 'perk': dog.up = at >= 200 && at < 1600; break                       // lifts its head
      case 'snooze': z(layout.optional.dog.x + 16, layout.optional.dog.y - 3); break
    }
  }

  // The desk of someone using a tool: a gentle bob in time with the sit frames, and a few motes
  // of the trade. They stay beside and below the speech bubble, never over it.
  function playWork(scene, who, t, X, Y, tweak) {
    const seed = own(seeds, who) ? seeds[who] : seeds.visitor
    const put = (kind, dx, dy, v) => mote(scene, kind, X + dx, Y + dy, v, who)
    if (Math.floor(t / (frameMs.sit * 2)) % 2) tweak.squash = -1
    const hands = (kind, every, life, v) => stream(t, every, life, null, (j, age) => {
      const side = j % 2 ? 1 : -1
      put(kind, 8 + side * (5 + age / 90), 15 - (4 + mix(seed, j, 5) % 3) * arc(age / life), v(j, age))
    })
    switch (who) {
      // Sparks off the keys, each flaring half way.
      case 'builder': hands('star', 400, 600, (j, age) => age >= 200 && age < 400 ? 1 : 0); break
      case 'writer': hands('fleck', 420, 640, j => mix(seed, j, 6) % 2); break // flecks of ink
      case 'researcher':                                                        // a page turning off the pile
        stream(t, 1200, 900, null, (j, age) => put('page', 26 + age / 90, 2 - 5 * arc(age / 900) + age / 150, Math.min(2, Math.floor(age / 300))))
        break
      case 'deep-researcher':                                                   // stars over the chart and the globe
        stream(t, 450, 1350, null, (j, age) => {
          const r = mix(seed, j, 7)
          put('star', j % 2 ? -15 + r % 11 : 19 + r % 12, -1 + (r >>> 8) % 7, age < 300 || age >= 1050 ? 0 : 1)
        })
        break
      case 'artist':                                                            // dabs of colour on the easel
        stream(t, 500, 2400, null, (j, age) => {
          const r = mix(seed, j, 7)
          put('blob', 19 + r % 11, -1 + (r >>> 8) % 7, j % 4)
        })
        break
      case 'composer':                                                          // notes off the keyboard
        stream(t, 800, 1600, null, (j, age) => put('note', 37 + age / 130, 1 - age / 300 + Math.sin(age / 250), j % 2))
        break
      case 'codex':                                                             // lines of code scrolling by
        stream(t, 340, 1360, null, (j, age) => {
          const r = mix(seed, j, 7)
          put('glyph', -8 + r % 3, 14 - age / 100, 1 + (r >>> 4) % 3)
        })
        break
      default: hands('fleck', 500, 700, j => j % 2)
    }
  }

  // Confetti for a finished run, `age` ms into the hop: up from the head, out and down.
  function confetti(scene, who, age, salt, X, Y) {
    const seed = own(seeds, who) ? seeds[who] : seeds.visitor
    for (let i = 0; i < CONFETTI; i++) {
      const u = (age - i % 3 * 60) / 1000
      if (u < 0 || u > 1.1) continue
      const r = mix(seed, i, salt)
      const reach = r % 23 - 11, height = 9 + (r >>> 8) % 8
      mote(scene, 'confetti', X + 8 + reach * u, Y + 2 - height * 4 * u * (1 - u) + 14 * u * u,
           i % 3 + 3 * (Math.floor(age / 350 + i) % 2), who)
    }
  }

  // ---- Pets on the move ----
  //
  // Khione (the cat) and Oreo (the dog) leave their places now and then. WHEN Khione sets out
  // is a matter of the scene time alone (`catTripAt`); WHERE she goes is settled from the scene
  // as she leaves (`catPick`). Oreo goes when Kasey does, and now and then to meet someone.
  // Everything lives in `scene.roam`; the renderer draws `home`, `pose`, `frame`, `dir`, `ax`,
  // `ay` and `z` of each pet and decides nothing.
  //
  // Pets get out of people's way, never the other way round: nothing here changes a person's
  // path. A pet walks only on open floor (`petBlocked`) and settles only where no one stands and
  // no word is drawn (`petMayRest`, `restOk`). With reduced motion or in a calm room both stay
  // at home, as still as they were before any of this.

  const PET_MS = 1800           // how long a pet makes of being petted
  const PET_FEET = 12           // a pet's feet, below the top of the floor tile under them
  const CAT_SPEED = 40          // px per second: an amble
  const DOG_SPEED = 80, DOG_RUN = 104
  const CAT_CYCLE_MS = 300000   // Khione goes out once in every five minutes ...
  const CAT_FIRST_MS = 120000   // ... two minutes into them, give or take (see `catTrip`) ...
  const CAT_AWAY_MS = 125000    // ... and turns for home this long after leaving, at the latest
  const CAT_GRACE_MS = 5000     // a start missed by more than this (a sleeping tab) is let go
  const CAT_LAST_MS = 25000     // no new stop with less than this left
  const CAT_SETTLE_MS = 5000    // she sits this long before curling up ...
  const CAT_WAKE_MS = 2400      // ... and is awake again this long before she moves on
  const HOP_MS = 450            // up on to a desk, or down from it
  const CUE_STAY_MS = 20000
  const DOG_REST_MS = 45000     // Oreo lies at least this long between two outings
  const DOG_OUT_MS = 40000      // the longest he is out to meet someone
  const GREET_MS = 2600
  const TRAIL = 8               // how many of its leader's last tiles the dog remembers

  const petHomes = { cat: layout.pets.cat.home, dog: layout.pets.dog.home }
  // Shut to pets though people use them: the hole in the table, its gate, and the door.
  const petWalls = new Set([layout.table.home, layout.table.gateTile, layout.door].map(tile => tile.join()))
  // A pet walks where people do, less those, and each may lie on its own place. `who`: 'cat' or 'dog'.
  function petBlocked(who, c, r, assets) {
    const key = c + ',' + r
    if (key === petHomes.cat.join()) return who !== 'cat'
    if (key === petHomes.dog.join()) return who !== 'dog'
    return isBlocked(c, r, assets) || petWalls.has(key)
  }

  // Where a pet may never settle, though it may walk through: where someone stands (at the
  // table, at the gate, at a desk, beside the hot desk, in the door), under a desk's name plate
  // and the lines below it, and on the other pet's place.
  const noRest = new Set()
  {
    const table = layout.table
    const never = tile => noRest.add(tile.join())
    for (const tile of [table.home, table.gateTile, table.exit, layout.door, [layout.door[0], layout.door[1] + 1],
                        layout.hotdeskStand, petHomes.cat, petHomes.dog]) never(tile)
    for (const side of Object.values(table.sides)) never(side.tile)
    for (const tile of table.waiting.concat(layout.hotdesk)) never(tile)
    for (const [id, station] of Object.entries(layout.stations)) {
      const [c, r] = station.seat
      if (id !== 'visitor') never(standTile(id))
      // The hot desk's plate, its "+N" and the names under the visitors standing beside it are wider.
      const reach = id === 'visitor' ? 5 : 2
      for (let dc = -reach; dc <= reach; dc++) for (const dr of [0, 1]) noRest.add((c + dc) + ',' + (r + dr))
    }
  }
  const petMayRest = (c, r) => !noRest.has(c + ',' + r)
  // The floor a speech bubble hangs over while its desk is in use: tile -> the desks it belongs to.
  const bubbleZones = new Map()
  for (const [id, station] of Object.entries(layout.stations)) {
    const [c, r] = station.desk
    for (let dc = -2; dc <= 2; dc++) {
      const key = (c + dc) + ',' + (r - 1)
      bubbleZones.set(key, (bubbleZones.get(key) || []).concat(id))
    }
  }
  // Is somebody at this desk, on the way to it or about to be sent there?
  function deskLive(scene, demand, id) {
    if (id === 'visitor') return scene.visitors.length > 0
    if (!own(demand, id)) return false
    return demand[id].shown !== 'idle' || scene.crew[id].at !== 'table' || Boolean(scene.pending[id])
  }
  // May a pet settle on this tile just now? Not under a bubble, nor beside a visitor's name.
  function restOk(scene, demand, c, r) {
    if (!petMayRest(c, r)) return false
    for (const id of bubbleZones.get(c + ',' + r) || []) if (deskLive(scene, demand, id)) return false
    for (const visitor of scene.visitors) {
      const [vc, vr] = tileOf(visitor)
      // Its name is written under its feet; standing at the hot desk, its bubble is two rows up.
      if (vr === r && Math.abs(vc - c) <= 1) return false
      if (visitor.mode === 'stay' && vr - 2 === r && Math.abs(vc - c) <= 2) return false
    }
    return true
  }

  const finders = {
    cat: assets => (c, r) => petBlocked('cat', c, r, assets),
    dog: assets => (c, r) => petBlocked('dog', c, r, assets)
  }
  const petPath = (who, from, to, assets) => route(from, to, finders[who](assets))
  const endOf = walker => walker.path ? walker.path[walker.path.length - 1] : tileOf(walker)
  // The tile a walker is on, or is stepping on to.
  const nextOf = walker => walker.path && walker.p > 0 && walker.i < walker.path.length - 1 ? walker.path[walker.i + 1] : tileOf(walker)

  // Sends a pet to a tile, turning it round mid-step if need be (as `redirect` does a person).
  // false, with nothing changed, when there is no way there.
  function petGo(pet, who, to, assets) {
    const stepping = pet.path && pet.i < pet.path.length - 1 && pet.p > 0
    const from = stepping ? pet.path[pet.i] : tileOf(pet)
    const rest = petPath(who, from, to, assets)
    if (!rest) return false
    if (stepping) {
      const next = pet.path[pet.i + 1]
      if (rest.length > 1 && same(rest[1], next)) pet.path = rest
      else {
        pet.path = [next.slice()].concat(rest)
        pet.p = TILE - pet.p
      }
    } else {
      pet.path = rest
      pet.p = 0
    }
    pet.i = 0
    return true
  }

  // The nearest tile to `from` a pet may settle on, not one of `avoid`, at most four steps off.
  function restNear(scene, demand, who, from, avoid, assets) {
    const shut = finders[who](assets)
    const seen = new Set([from.join()])
    const queue = [[from[0], from[1], 0]]
    for (let head = 0; head < queue.length; head++) {
      const [c, r, far] = queue[head]
      if (restOk(scene, demand, c, r) && !avoid.some(tile => tile[0] === c && tile[1] === r)) return [c, r]
      if (far === 4) continue
      for (const [dc, dr] of steps) {
        const key = (c + dc) + ',' + (r + dr)
        if (seen.has(key) || !onFloor(c + dc, r + dr) || shut(c + dc, r + dr)) continue
        seen.add(key)
        queue.push([c + dc, r + dr, far + 1])
      }
    }
    return null
  }

  // Khione's outing in five-minute cycle `k`, from the cycle's number alone: when she sets out,
  // how many places she stops at (one, or two in every third or so), how long she stays at each
  // and when she turns for home whatever she is doing.
  function catTrip(k) {
    const seed = seeds.cat
    const start = k * CAT_CYCLE_MS + CAT_FIRST_MS + mix(seed, k, 11) % 51 * 1000
    const stops = mix(seed, k, 12) % 3 === 0 ? 2 : 1
    const stay = stops === 2 ? [45000 + mix(seed, k, 13) % 11 * 1000, 45000 + mix(seed, k, 14) % 11 * 1000]
                             : [70000 + mix(seed, k, 13) % 31 * 1000]
    return { k, start, stops, stay, home: start + CAT_AWAY_MS }
  }
  // The outing of the cycle scene time `t` falls in (it may be over, or not begun), or null.
  const catTripAt = t => Number.isFinite(t) && t >= 0 ? catTrip(Math.floor(t / CAT_CYCLE_MS)) : null

  // Who has sat working longest: by the start of their oldest open run when the snapshot gives
  // one, else by how long the scene has seen them at it. null when nobody is.
  function longestWorking(scene, demand, snap) {
    let best = null, most = -Infinity
    for (const key of Object.keys(demand)) {
      const actor = scene.actors[key]
      if (!actor || actor.pose !== 'sit' || !own(scene.roam.since, key)) continue
      let first = Infinity
      for (const run of arr(demand[key].a.runs)) if (run && Number.isFinite(run.startedAt)) first = Math.min(first, run.startedAt)
      const age = Number.isFinite(first) && Number.isFinite(snap.now) ? snap.now - first : scene.t - scene.roam.since[key]
      if (age > most) {
        most = age
        best = key
      }
    }
    return best
  }

  // On a desk she lies at its left end, clear of whoever sits there and of the count beside them.
  function perchOf(key) {
    const [c, r] = layout.stations[key].desk
    return { tile: [c - 2, r], x: c * TILE - 13, y: r * TILE + 12, z: r * TILE + 24.5 }
  }
  const catSpots = {
    desk: key => ({ kind: 'desk', key, tile: perchOf(key).tile, perch: true, nap: true }),
    hotdesk: () => ({ kind: 'hotdesk', key: 'visitor', tile: perchOf('visitor').tile, perch: true, nap: true }),
    rug: () => ({ kind: 'rug', key: null, tile: layout.pets.cat.rug.slice(), perch: false, nap: true }),
    window: i => ({ kind: 'window', key: layout.pets.cat.windows[i].desk, tile: layout.pets.cat.windows[i].tile.slice(), perch: false, nap: false }),
    bed: () => ({ kind: 'bed', key: null, tile: petHomes.cat.slice(), perch: false, nap: false })
  }
  // Is the place she is at, or bound for, still hers to have? A desk always is. The floor under
  // a window is until its desk is used (the bubble hangs there); the hot desk until a visitor comes.
  function spotOk(scene, demand, spot) {
    if (spot.kind === 'desk' || spot.kind === 'bed') return true
    if (spot.kind === 'hotdesk') return !scene.visitors.length
    return restOk(scene, demand, spot.tile[0], spot.tile[1])
  }

  // Where Khione goes next, by preference: the desk of whoever has worked longest (two times in
  // three at once, else as her second stop), then under a window, on the rug by the table or on
  // the hot desk. Never the same kind of place twice in one outing. null: nowhere, so home.
  function catPick(scene, demand, snap, assets) {
    const cat = scene.roam.cat, trip = cat.trip
    const roll = mix(seeds.cat, trip.k, 20 + trip.n)
    const from = tileOf(cat)
    const fits = spot => !trip.was.includes(spot.kind) && spotOk(scene, demand, spot) && Boolean(petPath('cat', from, spot.tile, assets))
    const worker = longestWorking(scene, demand, snap)
    const desk = worker && fits(catSpots.desk(worker)) ? catSpots.desk(worker) : null
    if (desk && (trip.desk || trip.n > 0 || roll % 3 < 2)) return desk
    const side = (roll >>> 16) % 2
    const windows = [catSpots.window(side), catSpots.window(1 - side)]
    const pull = (roll >>> 8) % 9
    const order = pull < 4 ? windows.concat(catSpots.rug(), catSpots.hotdesk())
      : pull < 7 ? [catSpots.rug()].concat(windows, catSpots.hotdesk())
      : [catSpots.hotdesk(), catSpots.rug()].concat(windows)
    return order.find(fits) || desk
  }

  // On from where she is: to the next stop if the outing has one left, else home to bed.
  function catLeave(scene, demand, snap, assets) {
    const cat = scene.roam.cat, trip = cat.trip
    let spot = trip.n < trip.stops && scene.t + CAT_LAST_MS < trip.home ? catPick(scene, demand, snap, assets) : null
    if (spot) {
      trip.n++
      trip.was.push(spot.kind)
    } else spot = catSpots.bed()
    cat.spot = spot
    cat.mode = 'walk'
    cat.since = scene.t
    if (!petGo(cat, 'cat', spot.tile, assets)) place(cat, spot.tile)
  }

  function catHome(cat, t) {
    place(cat, petHomes.cat)
    cat.mode = 'home'
    cat.since = t
    cat.trip = null
    cat.spot = null
    cat.dir = 'down'
  }

  const petted = (pet, t) => pet.petAt != null && t - pet.petAt >= 0 && t - pet.petAt < PET_MS

  function stepCat(scene, demand, snap, dt, assets) {
    const cat = scene.roam.cat, t = scene.t
    const plan = catTripAt(t)
    const due = Boolean(plan) && cat.done !== plan.k && t >= plan.start
    if (cat.mode === 'home' && (cat.cue || (due && t < plan.start + CAT_GRACE_MS))) {
      // A cue (the demo's) is an outing of its own: one stop, the desk if anyone is working.
      cat.trip = cat.cue ? { k: -++cat.cues, n: 0, stops: 1, stay: [cat.cue.stay], home: t + cat.cue.stay + 30000, was: [], desk: true }
                         : { k: plan.k, n: 0, stops: plan.stops, stay: plan.stay.slice(), home: plan.home, was: [], desk: false }
      catLeave(scene, demand, snap, assets)
      if (cat.spot.kind === 'bed') catHome(cat, cat.since)      // nowhere to go: she stays in
    }
    if (due) cat.done = plan.k
    cat.cue = null
    if (cat.mode === 'walk') {
      if (cat.spot.kind !== 'bed' && (t >= cat.trip.home || !spotOk(scene, demand, cat.spot))) {
        // Out of time, or the place has been taken: the stop she never reached does not count.
        cat.trip.n--
        catLeave(scene, demand, snap, assets)
      }
      // She stops to be petted.
      if (!petted(cat, t) && walk(cat, CAT_SPEED * dt / 1000)) {
        if (cat.spot.kind === 'bed') catHome(cat, t)
        else {
          cat.mode = cat.spot.perch ? 'up' : 'stay'
          cat.since = t
          cat.until = Math.min(t + cat.trip.stay[cat.trip.n - 1], cat.trip.home)
        }
      }
    } else if (cat.mode === 'up') {
      if (t - cat.since >= HOP_MS) {
        cat.mode = 'stay'
        cat.since = t
      }
    } else if (cat.mode === 'stay') {
      if (t >= cat.until || !spotOk(scene, demand, cat.spot)) {
        if (cat.spot.perch) {
          cat.mode = 'down'
          cat.since = t
        } else catLeave(scene, demand, snap, assets)
      }
    } else if (cat.mode === 'down' && t - cat.since >= HOP_MS) catLeave(scene, demand, snap, assets)
  }

  // What the renderer draws of Khione this moment.
  function poseCat(scene, off) {
    const cat = scene.roam.cat, t = scene.t
    const age = t - cat.petAt, happy = petted(cat, t)
    const into = t - cat.since
    let ax = Math.round(cat.x) + 8, ay = Math.round(cat.y) + PET_FEET, z = ay
    let pose = 'sit', frame = 0, asleep = false
    cat.home = cat.mode === 'home'
    // A slow blink while she is petted; in a still room, one frame of it.
    cat.blink = happy && (off || (age >= 200 && age < PET_MS - 300))
    if (cat.home) frame = cat.blink ? 3 : 0
    else if (cat.mode === 'walk') {
      if (happy) frame = 3
      else {
        pose = 'walk'
        frame = Math.floor(t / 130) % 4
      }
    } else {
      const perch = cat.spot.perch ? perchOf(cat.spot.key) : null
      if (perch) z = perch.z
      if (cat.mode === 'stay') {
        if (perch) [ax, ay] = [perch.x, perch.y]
        const left = cat.until - t
        asleep = cat.spot.nap && into >= CAT_SETTLE_MS && left > CAT_WAKE_MS - 800
        if (happy) frame = 3
        else if (asleep) {
          pose = 'sleep'
          // Breathing, then a stretch as she wakes.
          frame = left > CAT_WAKE_MS ? Math.floor(into / 1400) % 2 : left > CAT_WAKE_MS - 400 ? 2 : 3
        } else frame = t % 6000 >= 5600 ? 1 : t % 9000 >= 3000 && t % 9000 < 3300 ? 2 : 0
      } else {
        // A hop between the floor beside the desk and its top.
        const u = Math.max(0, Math.min(1, into / HOP_MS)), k = cat.mode === 'up' ? u : 1 - u
        ax = Math.round(ax + (perch.x - ax) * k)
        ay = Math.round(ay + (perch.y - ay) * k - 6 * arc(u))
        pose = 'walk'
        frame = 1
        cat.dir = cat.mode === 'up' ? 'right' : 'left'
      }
    }
    const kind = cat.spot ? cat.spot.kind : 'home'
    Object.assign(cat, { ax, ay, z, pose, frame, happy, asleep,
                         doing: cat.home ? 'home' : cat.mode === 'walk' ? (kind === 'bed' ? 'back' : 'walk') : kind,
                         on: !cat.home && cat.mode !== 'walk' && kind === 'desk' ? cat.spot.key : null })
  }

  // Whom the dog is with: { walker, moving, done }, or null when they have gone.
  function leaderOf(scene, lead) {
    if (lead === 'kasey') {
      const kasey = scene.kasey, at = tileOf(kasey)
      const out = Boolean(kasey.job) && (kasey.job.phase === 'out' || kasey.job.phase === 'give')
      // Followed until he steps back in through the gate.
      return { walker: kasey, moving: Boolean(kasey.path), done: !out && petWalls.has(at.join()) }
    }
    const id = lead.slice(lead.indexOf(':') + 1)
    if (lead.startsWith('visitor:')) {
      const visitor = findVisitor(scene, id)
      return visitor ? { walker: visitor, moving: Boolean(visitor.path), done: visitor.mode !== 'enter' } : null
    }
    const member = own(scene.crew, id) ? scene.crew[id] : null
    return member ? { walker: member, moving: Boolean(member.path), done: member.at !== 'toTable' } : null
  }

  function dogBack(dog, assets) {
    dog.mode = 'back'
    dog.lead = null
    dog.trail = []
    dog.sitAt = null
    dog.until = null
    if (!petGo(dog, 'dog', petHomes.dog, assets)) place(dog, petHomes.dog)
  }

  function stepDog(scene, demand, dt, assets) {
    const dog = scene.roam.dog, t = scene.t, kasey = scene.kasey
    // Each visitor coming in at the door, and each crew member setting off back to the table,
    // is one chance for an outing. He takes about one in two of the first and one in three of
    // the second, and none before he has had his rest.
    const free = dog.mode === 'home' && t >= dog.freeAt
    const seen = {}
    let want = null
    const chance = (name, one) => {
      seen[name] = true
      if (own(dog.seen, name)) return
      dog.n++
      if (free && !want && mix(seeds.dog, dog.n, 21) % one === 0) want = name
    }
    for (const visitor of scene.visitors) if (visitor.mode === 'enter') chance('visitor:' + visitor.runId, 2)
    for (const key of Object.keys(scene.crew)) if (scene.crew[key].at === 'toTable') chance('crew:' + key, 3)
    dog.seen = seen
    // Kasey going out through the gate comes first, even in the middle of another outing.
    if (kasey.job && kasey.job.phase === 'out' && dog.lead !== 'kasey' && (free || dog.mode !== 'home')) want = 'kasey'
    if (want) {
      if (dog.mode === 'home') dog.out = t
      Object.assign(dog, { mode: 'follow', lead: want, trail: [], heel: want === 'kasey', sitAt: null, until: null, since: t })
    }

    if (dog.mode === 'follow') {
      const leader = leaderOf(scene, dog.lead)
      const late = dog.lead !== 'kasey' && t - dog.out >= DOG_OUT_MS
      if (!leader || late || (leader.done && dog.lead === 'kasey')) dogBack(dog, assets)
      else if (leader.done) {
        // A moment beside whoever he came to meet, if there is somewhere to sit close by.
        const seat = restNear(scene, demand, 'dog', nextOf(dog), [tileOf(leader.walker)], assets)
        if (seat && petGo(dog, 'dog', seat, assets)) dog.mode = 'greet'
        else dogBack(dog, assets)
      } else {
        const at = tileOf(leader.walker), mine = tileOf(dog)
        const last = dog.trail[dog.trail.length - 1]
        if (!petBlocked('dog', at[0], at[1], assets) && !(last && same(last, at))) {
          dog.trail.push(at)
          if (dog.trail.length > TRAIL) dog.trail.shift()
        }
        let goal = null
        if (!leader.moving) {
          // The leader has stopped: he sits down near by, out of the way they came.
          if (!dog.sitAt) dog.sitAt = restNear(scene, demand, 'dog', nextOf(dog), dog.trail.concat([at]), assets)
          goal = dog.sitAt
        } else {
          dog.sitAt = null
          const way = petPath('dog', mine, at, assets)
          const reach = way ? way.length - 1 : Infinity
          if (!dog.heel) {
            // Up to within two tiles of whoever he is meeting ...
            if (reach <= 2) dog.heel = true
            else if (way) goal = way[way.length - 3]
          }
          if (dog.heel) {
            // ... then two tiles behind them, once they have gone past: not while the place to
            // be is further off than they are, which is when they are coming his way.
            const behind = dog.trail[dog.trail.length - 3]
            const far = behind ? petPath('dog', mine, behind, assets) : null
            if (far && far.length - 1 < reach) goal = behind
          }
        }
        if (goal && !same(goal, endOf(dog))) petGo(dog, 'dog', goal, assets)
        // Between two tiles of a moving leader he is still on the trot, not sitting down.
        dog.trot = leader.moving && Boolean(goal)
      }
    }
    if (dog.mode !== 'follow') dog.trot = false
    if (dog.mode === 'greet' && !dog.path) {
      if (dog.until == null) dog.until = t + GREET_MS
      else if (t >= dog.until) dogBack(dog, assets)
    }
    // He stops to be petted, and runs to catch up.
    if (dog.path && !petted(dog, t)) {
      // At his leader's own pace when close behind, faster the further he has to go.
      const left = dog.path.length - 1 - dog.i
      walk(dog, (dog.mode !== 'follow' ? DOG_SPEED : left > 2 ? DOG_RUN : left > 1 ? DOG_SPEED : SPEED) * dt / 1000)
    }
    if (dog.mode === 'back' && !dog.path) Object.assign(dog, { mode: 'home', since: t, freeAt: t + DOG_REST_MS, dir: 'down' })
  }

  // What the renderer draws of Oreo this moment.
  function poseDog(scene, demand, off) {
    const dog = scene.roam.dog, t = scene.t
    const age = t - dog.petAt, happy = petted(dog, t)
    // Petted, he wags hard and pants: the happy frame and the wag, turn about.
    const pant = off ? 3 : Math.floor(age / 200) % 2 ? 2 : 3
    const [c, r] = tileOf(dog)
    let pose = 'sit', frame = 0
    dog.home = dog.mode === 'home'
    if (dog.home) {
      // Lying down, breathing; sitting up when petted.
      if (happy) frame = pant
      else {
        pose = 'sleep'
        frame = off ? 0 : Math.floor(t / 1400) % 2
      }
    } else if (happy) frame = pant
    else if (dog.path || dog.trot) {
      pose = 'walk'
      frame = Math.floor(t / 100) % 4
    } else if (same([c, r], petHomes.dog) || restOk(scene, demand, c, r)) frame = Math.floor(t / 350) % 2 ? 2 : 0     // sitting, wagging
    else pose = 'walk'      // on his feet for a moment where he may not sit
    const kind = dog.lead ? dog.lead.split(':')[0] : null
    Object.assign(dog, { ax: Math.round(dog.x) + 8, ay: Math.round(dog.y) + PET_FEET, z: Math.round(dog.y) + PET_FEET,
                         pose, frame, happy, doing: dog.home ? 'home' : kind || 'back',
                         with: kind === 'crew' ? dog.lead.slice(5) : null })
  }

  // Both pets, once a step. `off`: reduced motion or a calm room, where they stay at home.
  function stepPets(scene, demand, snap, dt, off, assets) {
    const roam = scene.roam, { cat, dog } = roam, t = scene.t
    if (off) {
      if (cat.mode !== 'home') catHome(cat, t)
      if (dog.mode !== 'home') {
        place(dog, petHomes.dog)
        Object.assign(dog, { mode: 'home', since: t, lead: null, trail: [], trot: false, sitAt: null, until: null, dir: 'down' })
      }
      const plan = catTripAt(t)
      if (plan && t >= plan.start) cat.done = plan.k
      cat.cue = null
      dog.seen = {}
      roam.since = {}
    } else {
      // Since when each crew member has sat working, for `longestWorking`.
      for (const key of Object.keys(roam.since)) if (!own(demand, key)) delete roam.since[key]
      for (const key of Object.keys(demand)) {
        const actor = scene.actors[key]
        const at = actor.pose === 'sit' && (actor.status === 'working' || actor.status === 'handed')
        if (!at) delete roam.since[key]
        else if (!own(roam.since, key)) roam.since[key] = t
      }
      stepCat(scene, demand, snap, dt, assets)
      stepDog(scene, demand, dt, assets)
    }
    poseCat(scene, off)
    poseDog(scene, demand, off)
  }

  // The motes that go with them: z's over a sleeping cat, hearts over a petted one. The dog's
  // wagging and panting are frames. Marked `who` 'khione', so nothing mistakes them for a gag.
  function playRoam(scene) {
    const { cat } = scene.roam, t = scene.t
    // At home her head is at the left of the bed; out and about it is over her feet.
    const hx = cat.home ? layout.cat.x + 3 : cat.ax - 2, hy = cat.home ? layout.cat.y - 6 : cat.ay - 15
    if (cat.happy) {
      stream(t - cat.petAt, 450, 900, 2, (j, age) => mote(scene, 'heart', hx + j % 2 * 5, hy - age / 90, age < 250 ? 0 : 1, 'khione'))
    } else if (cat.asleep && cat.pose === 'sleep') {
      stream(t - cat.since - CAT_SETTLE_MS, 2600, 1500, null, (j, age) =>
        mote(scene, 'z', cat.ax + 4 + age / 250 + j % 2, cat.ay - 10 - age / 160, age < 500 ? 0 : 1, 'khione'))
    }
  }

  const newTweak = () => ({ lift: 0, squash: 0, scan: null, dir: null, pose: null, frame: null })

  // Works out everything whimsical for this moment. Runs last, over a scene that is otherwise
  // complete, and changes none of what the rest of the model decided.
  function whimsy(scene, demand, off, assets) {
    const t = scene.t, kasey = scene.kasey
    scene.particles = []
    scene.pets = { cat: { ear: false, tall: false }, dog: { wag: false, up: false, until: off ? 0 : scene.pets.dog.until } }
    kasey.gag = null
    kasey.tweak = null
    for (const visitor of scene.visitors) {
      const seated = visitor.mode === 'stay' && visitor.pose === 'sit'
      visitor.phase = seated ? workPhase(visitor.state, { tool: visitor.tooling ? 'x' : '' }, false) : null
      visitor.tweak = null
      visitor.thought = null
    }
    if (off) {
      kasey.idleSince = null
      scene.greet = null
      for (const key of Object.keys(demand)) Object.assign(scene.crew[key], { idleSince: null, was: null, back: false, ahaAt: null })
      return
    }

    // Who has nothing to do, and since when. A gag only plays for someone who was already
    // standing idle when it began: nobody walks into the middle of one.
    const arrived = []
    for (const key of Object.keys(demand)) {
      const member = scene.crew[key], actor = scene.actors[key]
      if (member.was === 'toTable' && actor.where === 'table') member.back = true
      else if (actor.where !== 'table') member.back = false
      member.was = actor.where
      const free = actor.where === 'table' && !actor.moving && actor.status === 'idle' && !actor.alert &&
        actor.pose !== 'celebrate' && actor.puff == null && member.lean === 1 && !scene.pending[key]
      if (!free) member.idleSince = null
      else if (member.idleSince == null) {
        member.idleSince = t
        if (member.back) arrived.push(key)
        member.back = false
      }
    }
    const kaseyFree = !kasey.job && !kasey.queue.length && !kasey.path && atHome(kasey) && !kasey.alert
    if (!kaseyFree) kasey.idleSince = null
    else if (kasey.idleSince == null) kasey.idleSince = t
    // The pets play theirs at home only, and not when they have only just come back.
    const { cat: khione, dog: oreo } = scene.roam
    const dogArt = Boolean(assets?.tiles?.frames?.dog)
    const since = who => who === 'kasey' ? kasey.idleSince : who === 'cat' ? (khione.home ? khione.since : null)
      : who === 'dog' ? (dogArt && oreo.home ? oreo.since : null) : own(scene.crew, who) ? scene.crew[who].idleSince : null

    // The scheduled gags, less any that would run into a wave.
    let greet = scene.greet
    if (greet && t >= greet.until + GAG_SLOT_MS) greet = scene.greet = null
    const playing = gagsAt(t).filter(gag => {
      if (greet && gag.start < greet.until && gag.start + gag.ms > greet.t0) return false
      const idle = since(gag.who)
      return idle != null && idle <= gag.start
    })
    // Back at the table from a desk: a wave with a neighbour, if the room is otherwise still.
    if (!greet && !playing.length) {
      for (const key of arrived) {
        const mate = neighbours(key).find(other => own(scene.crew, other) && scene.crew[other].idleSince != null)
        if (!mate) continue
        greet = scene.greet = { a: key, b: mate, t0: t, until: t + WAVE_MS }
        break
      }
    }
    if (greet && t < greet.until) {
      if (since(greet.a) == null || since(greet.b) == null) greet.until = t
      else {
        const wave = (who, other) => ({ who, name: 'wave', start: greet.t0, ms: WAVE_MS, at: t - greet.t0,
                                         toward: toward(who, other), right: ring.indexOf(who) < ring.indexOf(other) })
        playing.push(wave(greet.a, greet.b), wave(greet.b, greet.a))
      }
    }

    for (const gag of playing) {
      const { who, name, at, ms } = gag
      if (who === 'cat' || who === 'dog') {
        playPet(scene, gag)
        continue
      }
      const actor = who === 'kasey' ? kasey : scene.actors[who]
      const facing = actor.dir
      if (name === 'look') gag.toward = toward(who, neighbours(who)[mix(seeds[who], gag.start, 9) % 2])
      const tweak = newTweak()
      playGag(scene, gag, Math.round(actor.x), Math.round(actor.y) - 13, facing, tweak)
      if (tweak.dir) Object.assign(tweak, standing(assets, who, tweak.dir, t, false))
      actor.gag = { name, at, ms }
      actor.tweak = tweak
    }

    // The dog looks up and wags while anyone walks past it.
    const dog = layout.optional.dog, pet = scene.pets.dog
    if (dogArt && oreo.home) {
      const passing = walker => Math.abs(walker.x + 8 - dog.x - 12) <= 40 && Math.abs(walker.y + 8 - dog.y - 9) <= 30
      if ((kasey.moving && passing(kasey)) || scene.visitors.some(v => v.path && passing(v)) ||
          Object.values(scene.actors).some(actor => actor.moving && passing(actor))) pet.until = t + 700
      if (t < pet.until) {
        pet.up = true
        pet.wag = Math.floor(t / 350) % 2 === 0
      }
      // Petted where he lies: head up, and a harder wag.
      if (oreo.happy) {
        pet.up = true
        pet.wag = Math.floor((t - oreo.petAt) / 200) % 2 === 0
      }
    }
    playRoam(scene)

    // At the desks.
    for (const key of Object.keys(demand)) {
      const member = scene.crew[key], actor = scene.actors[key], { a, index } = demand[key]
      const X = Math.round(actor.x), Y = Math.round(actor.y) - (actor.pose === 'sit' ? 15 : 13)
      const tool = actor.phase === 'tool' ? str(a.bubble.tool) + ' ' + str(a.bubble.detail) : ''
      // A tool has just finished: a sparkle, unless one has only just played.
      if (member.tool && tool !== member.tool && actor.phase && (member.ahaAt == null || t - member.ahaAt >= AHA_REST_MS)) member.ahaAt = t
      member.tool = tool
      if (actor.phase && member.ahaAt != null && t - member.ahaAt < AHA_MS) mote(scene, 'star', X - 3, Y + 6, twinkle(t - member.ahaAt), key)
      const time = t + index * 90
      if (actor.phase === 'thinking' || actor.phase === 'waiting') {
        // Hands off the keys: three dots come and go, or an hourglass runs.
        actor.tweak = Object.assign(newTweak(), { frame: 0 })
        actor.thought = actor.phase === 'thinking' ? { kind: 'think', step: Math.floor(time / 450) % 4 }
                                                   : { kind: 'wait', step: Math.floor(time / 700) % 3 }
      }
      // Codex reports no tools of its own, so its code scrolls by whenever it is not waiting.
      if (actor.phase === 'tool' || (key === 'codex' && actor.phase === 'thinking')) {
        actor.tweak = newTweak()
        playWork(scene, key, time, X, Y, actor.tweak)
      }
    }
    for (const visitor of scene.visitors) {
      const X = Math.round(visitor.x), Y = Math.round(visitor.y) - 15
      if (visitor.phase === 'tool') {
        visitor.tweak = newTweak()
        playWork(scene, 'visitor', t, X, Y, visitor.tweak)
      } else if (visitor.phase === 'thinking') {
        visitor.tweak = Object.assign(newTweak(), { frame: 0 })
        visitor.thought = { kind: 'think', step: Math.floor(t / 450) % 4 }
      }
    }

    // A finished run: confetti while the hop lasts.
    for (const key of Object.keys(scene.cheer)) {
      const actor = scene.actors[key]
      if (actor) confetti(scene, key, CELEBRATE_MS - (scene.cheer[key] - t), scene.cheer[key] | 0, Math.round(actor.x), Math.round(actor.y) - 13)
    }
    for (const visitor of scene.visitors) {
      if (visitor.cheerUntil > t) {
        confetti(scene, 'visitor', CELEBRATE_MS - (visitor.cheerUntil - t), visitor.cheerUntil | 0, Math.round(visitor.x), Math.round(visitor.y) - 13)
      }
    }
  }

  // prev: the scene returned by the last call (null the first time). snapshot: the latest
  // section 5 snapshot. effects: effects to start now (from effectsCursor). dt: ms since the
  // last call. calm: no whimsy (see `calmRoom`). Returns a new scene; `prev` is not changed.
  function advance(prev, snapshot, effects, dt, reducedMotion, assets, calm) {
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
    trackParents(scene, snap)
    deriveActors(scene, demand, reduced, assets)
    deriveKasey(scene, snap, reduced, assets)
    // The pets come after everyone: they watch the room and nobody in it waits for them.
    stepPets(scene, demand, snap, elapsed, reduced || Boolean(calm), assets)
    whimsy(scene, demand, reduced || Boolean(calm), assets)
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
    isCrew, textWidth, boardLetters, boardSlates, boardLayout,
    GAG_SLOT_MS, MAX_GAGS, MAX_PARTICLES, AHA_MS, AHA_REST_MS, WAVE_MS, gagMs, repertoire, gagsAt, gagFor,
    workPhase, calmRoom, catBlink,
    PET_MS, CAT_CYCLE_MS, CAT_AWAY_MS, CAT_SPEED, DOG_REST_MS, catTripAt, petBlocked, petMayRest, petPath
  }
})
