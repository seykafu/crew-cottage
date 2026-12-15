const test = require('node:test')
const assert = require('node:assert/strict')
const { validate, lookup } = require('../public/assets')
const anim = require('../public/anim')
const { advance, layout, boardLayout, boardSlates, boardLetters, textWidth } = anim

const base = { version: 1, tile: 16, palette: [] }
const cell = [0, 0, 16, 24]
const character = { image: 'characters/artist.png', frameWidth: 16, frameHeight: 24,
  animations: { idle: [cell, [1, 0, 16, 24]], sit: [cell, cell], walk_left: Array(4).fill(cell) } }

test('manifest rejects untrusted paths and malformed entries independently', () => {
  for (const path of ['//host/x', '/x', 'a//x', '../x', 'a..b', 'file:x', 'https://host/x',
    'a\\x', '%2e%2e/x', 'x?y', 'x#y', './..', 'x\nx']) {
    const result = validate({ ...base, tiles: { image: path + '.png', frames: {} },
      audio: { music: path + '.m4a', done: 'audio/done.wav' } })
    assert.equal(result.tiles.image, undefined)
    assert.deepEqual(result.audio, { done: 'audio/done.wav' })
  }
  for (const raw of [null, [], {}, { ...base, tile: '16' }, { ...base, version: 2 },
    { ...base, characters: { artist: null }, audio: true, tiles: [] }]) {
    assert.ok(validate(raw).errors.length)
  }
  assert.deepEqual(validate(base).errors, [])
})

test('only the requested loaded image, animation and frame determine fallback', () => {
  const assets = validate({ ...base, characters: { artist: character, visitor: character },
    tiles: { image: 'tileset.png', frames: { desk: [0, 0, 60, 24], rug: [0, 0, 80, 30],
      plant: [0, 0, 0.5, 1], cat: [-1, 0, 1, 1] } } })
  const images = new Map()
  const get = (...args) => lookup(assets, images, ...args)
  assert.equal(lookup(null, images, 'tile', 'desk'), null)
  assert.equal(get('character', 'artist', 'idle', 0), null)
  images.set(character.image, { naturalWidth: 16, naturalHeight: 24 })
  assert.deepEqual(get('character', 'artist', 'idle', 0).rect, cell)
  assert.equal(get('character', 'artist', 'idle', 1), null)
  assert.equal(get('character', 'artist', 'celebrate', 0), null)
  assert.equal(get('character', 'builder', 'idle', 0), null)
  assert.ok(get('character', 'artist', 'walk', 3, 'left'))
  assert.equal(get('character', 'artist', 'walk', 3, 'right'), null)
  assert.ok(get('helper', 'builder', 'sit', 0))
  assert.equal(get('tile', 'desk'), null)
  images.set('tileset.png', { naturalWidth: 60, naturalHeight: 24 })
  assert.ok(get('tile', 'desk'))
  for (const key of ['rug', 'plant', 'cat', 'door']) assert.equal(get('tile', key), null)
})

test('reduced motion keeps both seated and standing visitors still across snapshots', () => {
  const snapshot = { visitors: [0, 1].map(slot => ({ slot, runId: String(slot) })) }
  const scene = advance(null, snapshot, [], 960, true)
  assert.deepEqual(scene.visitors.map(v => v.frame), [0, 0])
})

test('loader handles 404 and publishes only successful images once per path', async () => {
  const fs = require('node:fs')
  const vm = require('node:vm')
  const pending = [], messages = [], ready = []
  let response = { ok: false }
  const env = {
    console: { info: message => messages.push(message) },
    fetch: async url => {
      assert.equal(url, '/assets/manifest.json')
      return response
    },
    Image: class { set src(url) { pending.push({ url, image: this }) } }
  }
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/assets'), 'utf8'), env)
  await env.CrewAssets.load(assert.fail, assert.fail)
  assert.equal(messages.length, 1)
  response = { ok: true, json: async () => ({ ...base,
    characters: { artist: character, visitor: character },
    tiles: { image: 'tileset.png', frames: {} } }) }
  await env.CrewAssets.load(() => {}, path => ready.push(path))
  assert.deepEqual(pending.map(p => p.url), ['/assets/tileset.png', '/assets/characters/artist.png'])
  pending[0].image.onerror()
  assert.deepEqual(ready, [])
  pending[1].image.onload()
  assert.deepEqual(ready, ['characters/artist.png'])
})

test('scale defaults to one and must match the source tile size', () => {
  assert.equal(validate(base).scale, 1)
  assert.deepEqual(validate({ ...base, scale: 1 }).errors, [])
  for (const scale of [null, 0, '1', 2, 3]) {
    assert.ok(validate({ ...base, scale }).errors.length)
  }
})

function renderer() {
  const fs = require('node:fs')
  const vm = require('node:vm')
  const source = fs.readFileSync(require.resolve('../public/game'), 'utf8')
  const calls = [], fills = []
  const ctx = {
    scale(x, y) { assert.deepEqual([x, y], [2, 2]) },
    fillRect(...args) { fills.push(args) },
    drawImage(image, ...args) { calls.push(args) }
  }
  const canvas = { getContext: () => ctx, style: {} }
  const env = vm.createContext({
    CrewAnim: require('../public/anim'), CrewAssets: require('../public/assets'),
    document: { querySelector: () => canvas, documentElement: { clientWidth: 375 } }, matchMedia: () => ({ matches: false }),
    URLSearchParams, location: { search: '?procedural=1&hour=12' }, innerWidth: 800,
    performance, addEventListener() {}
  })
  // Run the drawing code without starting the event stream or timers.
  vm.runInContext(source.slice(source.indexOf('const { layout'), source.indexOf('function play('))
    .replace('export { layout }', ''), env)
  return { env, canvas, ctx, calls, fills, draw: code => vm.runInContext(code, env) }
}

test('Khione uses the closed eyes only during a blink with a usable alternate tile', () => {
  const { env, calls, fills, draw } = renderer()
  draw("images.set('t.png', {naturalWidth: 92, naturalHeight: 28})")
  for (const offset of [undefined, 46, 48]) {
    const frames = { cat: [0, 0, 46, 28] }
    if (offset !== undefined) frames.cat_blink = [offset, 0, 46, 28]
    env.manifest = validate({ ...base, scale: 2, tile: 32, tiles: { image: 't.png', frames } })
    assert.deepEqual(env.manifest.errors, [])
    calls.length = 0
    draw('assets = manifest; cat(2, 3, 0); cat(2, 3, 1)')
    const open = [0, 0, 46, 28, 0, 0, 23, 14]
    assert.deepEqual(calls, [open, offset === 46 ? [46, ...open.slice(1)] : open])
    assert.deepEqual(fills, [])
  }
})

test('procedural Khione stays inside the bed tile through blinks, ear flicks and stretches', () => {
  const { fills, draw } = renderer()
  function pose(blink, ear, tall) {
    fills.length = 0
    draw(`cat(2, 3, ${blink}, { ear: ${ear}, tall: ${tall} })`)
    for (const [x, y, w, h] of fills) assert.ok(x >= 0 && y >= 0 && x + w <= 23 && y + h <= 14)
    return fills.slice()
  }
  const open = pose(false, false, false)
  assert.notDeepEqual(pose(true, false, false), open)
  assert.notDeepEqual(pose(false, true, false), open)
  assert.notDeepEqual(pose(false, false, true), open)
  pose(true, true, true)
})

test('renderer repeats logical tiles and draws only available decor and stands', () => {
  const vm = require('node:vm')
  const { env, canvas, ctx, calls, fills } = renderer()
  vm.runInContext('optionalDecor()', env)
  assert.deepEqual(fills, [])
  assert.deepEqual(calls, [])
  // On a phone the room is scaled down to the page's width, keeping its shape.
  assert.deepEqual(canvas.style, { width: '339px', height: '231px' })
  const sizes = { lantern: [12, 18], scroll: [14, 30], shoji: [32, 40], bonsai: [16, 16],
    tea_set: [16, 10], coat_rack: [14, 34], umbrella_stand: [10, 16], dog: [24, 18] }
  assert.deepEqual(Object.keys(sizes).sort(), Object.keys(layout.optional).sort())
  for (const scale of [1, 2]) {
    const frames = { floor: [0, 0, 16 * scale, 16 * scale], wall: [0, 0, 16 * scale, 48 * scale] }
    for (const [name, [w, h]] of Object.entries(sizes)) {
      calls.length = fills.length = 0
      env.manifest = validate({ ...base, scale, tile: 16 * scale, tiles: { image: 't.png',
        frames: { ...frames, [name]: [0, 0, w * scale, h * scale] } } })
      assert.deepEqual(env.manifest.errors, [])
      vm.runInContext("assets = manifest; images.clear(); optionalDecor()", env)
      assert.equal(fills.length, 0)
      vm.runInContext("images.set('t.png', {naturalWidth: 128, naturalHeight: 128}); optionalDecor()", env)
      const { x, y } = env.CrewAnim.layout.optional[name]
      assert.deepEqual(calls, [[0, 0, w * scale, h * scale, x, y, w, h]])
      assert.equal(fills.length > 0, name === 'bonsai' || name === 'tea_set')
    }
    calls.length = 0
    vm.runInContext("tile('wall', 0, 0); tile('floor', 0, 48)", env)
    // 25 wall strips, then 25 by 14 floor tiles: the whole 400 by 272 room.
    assert.equal(calls.length, 25 + 25 * 14)
    assert.deepEqual(calls[24], [0, 0, 16 * scale, 48 * scale, 384, 0, 16, 48])
    assert.deepEqual(calls.at(-1), [0, 0, 16 * scale, 16 * scale, 384, 256, 16, 16])
    assert.equal(ctx.imageSmoothingEnabled, false)
  }
})

test('the meeting table, its gate and the dog are tiles; older chalkboard and rug sizes still pass', () => {
  const now = { meeting_table: [144, 72], meeting_gate: [24, 26], dog: [24, 18], chalkboard: [88, 34], rug: [192, 92], table: [88, 24] }
  const { table } = layout
  assert.deepEqual([table.w, table.h], now.meeting_table)
  assert.deepEqual([table.gate.w, table.gate.h], now.meeting_gate)
  for (const scale of [1, 2]) {
    const manifest = frames => validate({ ...base, scale, tile: 16 * scale, tiles: { image: 't.png', frames } })
    const sized = sizes => Object.fromEntries(Object.entries(sizes).map(([name, [w, h]]) => [name, [0, 0, w * scale, h * scale]]))
    const fresh = manifest(sized(now))
    assert.deepEqual(fresh.errors, [])
    assert.deepEqual(fresh.outdated, [])
    assert.deepEqual(Object.keys(fresh.tiles.frames).sort(), Object.keys(now).sort())

    const old = manifest(sized({ chalkboard: [53, 32], rug: [134, 57] }))
    assert.deepEqual(old.errors, [])
    assert.deepEqual(old.outdated, ['chalkboard is 53x32, now 88x34', 'rug is 134x57, now 192x92'])
    assert.deepEqual(old.tiles.frames.chalkboard, [0, 0, 53 * scale, 32 * scale])

    const wrong = manifest(sized({ chalkboard: [60, 32], rug: [134, 58], meeting_table: [112, 72], meeting_gate: [24, 28], dog: [18, 24] }))
    assert.equal(wrong.errors.length, 5)
    assert.match(wrong.errors.join('\n'), new RegExp('chalkboard.*expected ' + 88 * scale + 'x' + 34 * scale))
    assert.deepEqual(wrong.outdated, [])
    assert.ok(manifest({ octagon: [0, 0, 1, 1] }).errors.some(error => /Unknown tiles.frames key octagon/.test(error)))
  }
})

// Every piece of chalk writing as a rectangle in the same pixels as the slate.
const chalkRects = ({ scale, items, rule }) => items
  .map(item => ({ what: item.kind + ' ' + item.text, x: item.x, y: item.y, w: textWidth(item.text) * scale, h: 5 * scale }))
  .concat(rule ? [{ what: 'rule', x: rule.x, y: rule.y, w: rule.w, h: scale }] : [])
function assertOnSlate(slate, plan, note) {
  const rects = chalkRects(plan)
  for (const rect of rects) {
    assert.ok(rect.x >= slate.x && rect.y >= slate.y && rect.x + rect.w <= slate.x + slate.w && rect.y + rect.h <= slate.y + slate.h,
      `${note}: "${rect.what}" at ${rect.x},${rect.y} ${rect.w}x${rect.h} leaves the slate ${JSON.stringify(slate)}`)
    assert.ok(Number.isInteger(rect.x * 2) && Number.isInteger(rect.y * 2), note + ': on the backing pixel grid')
  }
  const words = rects.filter(rect => rect.what !== 'rule')
  words.forEach((a, i) => words.slice(i + 1).forEach(b => {
    const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
    assert.ok(apart, `${note}: "${a.what}" and "${b.what}" overlap`)
  }))
}
const boardWith = (count, total = 0) => ({
  total, rows: boardLetters.map(([actor], i) => ({ actor, count: typeof count === 'function' ? count(i) : count }))
})

test('chalkboard writing never leaves the slate, whatever the counts', () => {
  const boards = [
    null, {}, { total: 'x', rows: 'x' }, boardWith(0), boardWith(1, 8), boardWith(9, 72), boardWith(10, 80),
    boardWith(99, 792), boardWith(100, 800), boardWith(999, 999), boardWith(i => 10 ** (i % 4) - 1, 999),
    boardWith(i => i === 3 ? 999 : 0, 999), boardWith(i => [7, 0, 23, 148, 0, 3, 999, 61][i], 241),
    boardWith(1e9, 1e9), boardWith(-5, -5), boardWith(NaN, Infinity), boardWith(12.7, 99.9)
  ]
  // The two footprints in use, and awkward slates a future board might have, down to a tiny one.
  const slates = Object.values(boardSlates).concat([
    { x: 0, y: 0, w: 60, h: 20 }, { x: 5, y: 7, w: 44, h: 30 }, { x: 0, y: 0, w: 120, h: 12 },
    { x: 2, y: 2, w: 38, h: 40 }, { x: 0, y: 0, w: 47, h: 16 }, { x: 1, y: 1, w: 200, h: 60 }
  ])
  for (const slate of slates) {
    for (const board of boards) {
      const plan = boardLayout(slate, board)
      const note = `${slate.w}x${slate.h} slate, counts ${JSON.stringify(board?.rows?.map?.(row => row.count))}`
      assertOnSlate(slate, plan, note)
      assert.ok(plan.scale === 1 || plan.scale === 0.5)
      // Nothing is dropped to make it fit: every desk has its letter and its count, and the total is there.
      for (const [actor, letter] of boardLetters) {
        const at = plan.items.findIndex(item => item.kind === 'letter' && item.key === actor)
        assert.ok(at >= 0, note + ': ' + actor)
        assert.equal(plan.items[at].text, letter)
        const count = board?.rows?.find?.(row => row.actor === actor)?.count
        const shown = Number.isFinite(count) && count >= 1 ? String(Math.min(999, Math.floor(count))) : '-'
        assert.equal(plan.items[at + 1].text, shown, note + ': count for ' + actor)
      }
      const totals = plan.items.filter(item => item.kind === 'total')
      assert.equal(totals.length, 1, note + ': one total')
      const total = Number.isFinite(board?.total) ? Math.max(0, Math.min(999, Math.floor(board.total))) : 0
      assert.equal(totals[0].text, String(total), note + ': the total')
    }
  }
  // A slate too small for anything is left bare rather than written past.
  assert.deepEqual(boardLayout({ x: 0, y: 0, w: 20, h: 8 }, boardWith(999, 999)).items, [])
})

test('chalkboard: roomy lettering on the new board, the same counts squeezed onto the old one', () => {
  const big = boardSlates['88x34'], small = boardSlates['53x32']
  for (const board of [boardWith(0), boardWith(7, 56), boardWith(999, 999)]) {
    const plan = boardLayout(big, board)
    assert.equal(plan.scale, 1, 'full-size letters on the 88 by 34 board')
    assert.equal(plan.items[0].kind, 'heading')
    assert.ok(plan.rule)
  }
  // Up to two digits a desk the old board keeps full-size letters; beyond that it writes smaller.
  assert.equal(boardLayout(small, boardWith(99, 792)).scale, 1)
  const worst = boardLayout(small, boardWith(999, 999))
  assertOnSlate(small, worst, 'old board, all 999')
  // What used to happen: a third row written at y 29 on a slate that ends at y 25.
  for (const item of worst.items) assert.ok(item.y + 5 * worst.scale <= small.y + small.h)
  // Both slates sit inside their boards with the frame and the chalk tray outside them.
  assert.ok(big.x + big.w <= 88 && big.y + big.h <= 34 - 6, 'room for the tray under the new slate')
  assert.ok(small.x + small.w <= 53 && small.y + small.h <= 32 - 6)
})

test('the renderer writes the counts on the slate of the board that is on the wall', () => {
  const fs = require('node:fs')
  const vm = require('node:vm')
  const source = fs.readFileSync(require.resolve('../public/game'), 'utf8')
  const fills = [], images = []
  const canvas = { getContext: () => ctx, style: {} }
  const ctx = {
    scale() {},
    fillRect(x, y, w, h) { fills.push({ x, y, w, h, color: this.fillStyle }) },
    drawImage(image, ...args) { images.push(args) }
  }
  const env = vm.createContext({
    CrewAnim: anim, CrewAssets: require('../public/assets'),
    document: { querySelector: () => canvas, documentElement: { clientWidth: 1280 } },
    matchMedia: query => ({ matches: query === '(min-width: 960px)' }),
    URLSearchParams, location: { search: '?procedural=1&hour=12' }, innerWidth: 1280, innerHeight: 700,
    performance, addEventListener() {}
  })
  vm.runInContext(source.slice(source.indexOf('const { layout'), source.indexOf('function play('))
    .replace('export { layout }', ''), env)
  // Beside the panel in a 1280 by 700 window: twice the logical room, which is as tall as fits.
  assert.deepEqual(canvas.style, { width: '800px', height: '544px' })
  const slot = layout.wall.chalkboard
  const inside = (fill, box, note) => assert.ok(
    fill.x >= box.x && fill.y >= box.y && fill.x + fill.w <= box.x + box.w && fill.y + fill.h <= box.y + box.h,
    `${note}: chalk at ${fill.x},${fill.y} ${fill.w}x${fill.h} is off the slate ${JSON.stringify(box)}`)
  const boards = [boardWith(0), boardWith(3, 24), boardWith(999, 999), boardWith(i => [7, 0, 23, 148, 0, 3, 999, 61][i], 241)]

  // Procedural: the board is drawn first, ending with its duster; everything after is chalk.
  for (const board of boards) {
    fills.length = 0
    env.board = board
    vm.runInContext('snapshot = { board }; assets = null; chalkboard()', env)
    const slate = boardSlates['88x34']
    const box = { x: slot.x + slate.x, y: slot.y + slate.y, w: slate.w, h: slate.h }
    const slateFill = fills.find(fill => fill.w === slate.w && fill.h === slate.h)
    assert.deepEqual([slateFill.x, slateFill.y], [box.x, box.y], 'the procedural slate is where the layout thinks it is')
    const duster = fills.findIndex(fill => fill.w === 8 && fill.h === 2)
    assert.ok(duster > 0 && fills.length > duster + 20, 'chalk was written')
    assert.ok(fills[duster].y >= box.y + box.h - 1, 'the duster is on the tray')
    for (const fill of fills.slice(duster + 1)) inside(fill, box, 'procedural board')
  }

  // Art: both footprints at both scales. Only the chalk is drawn with fills.
  for (const scale of [1, 2]) {
    for (const [w, h] of [[88, 34], [53, 32]]) {
      env.manifest = validate({ ...base, scale, tile: 16 * scale, tiles: { image: 't.png', frames: { chalkboard: [0, 0, w * scale, h * scale] } } })
      assert.deepEqual(env.manifest.errors, [])
      for (const board of boards) {
        fills.length = images.length = 0
        env.board = board
        vm.runInContext("snapshot = { board }; assets = manifest; images.set('t.png', { naturalWidth: 512, naturalHeight: 512 }); chalkboard()", env)
        // A smaller board hangs in the middle of the space kept for the full one.
        const x = slot.x + Math.floor((88 - w) / 2), y = slot.y + Math.floor((34 - h) / 2)
        assert.deepEqual(images, [[0, 0, w * scale, h * scale, x, y, w, h]])
        const slate = boardSlates[w + 'x' + h]
        assert.ok(fills.length > 20)
        for (const fill of fills) inside(fill, { x: x + slate.x, y: y + slate.y, w: slate.w, h: slate.h }, `${w}x${h} art at scale ${scale}`)
        assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(boardPlace())', env)), { x, y, w, h, slate })
      }
    }
  }
  // The board stays between the window and the corkboard, and clear of the wall trim.
  assert.ok(slot.x >= layout.wall.windows[0] - 2 + 46 + 2 && slot.x + 88 <= layout.wall.corkboard.x - 2)
  assert.ok(slot.y >= 4 && slot.y + 34 <= 42)
})
