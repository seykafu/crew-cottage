import { createPanel } from './panel.js'

// The animation model and the demo script are classic scripts loaded before this module.
const { layout, characterPosition, chairPositions, frameAt, standFrame, advance, effectsCursor, truncate, roomSize,
        isCrew, textWidth, boardSlates, boardLayout, calmRoom, catBlink, PET_MS, TILE, WIDTH: W, HEIGHT: H } = globalThis.CrewAnim
export { layout }

const canvas = document.querySelector('main > canvas')
const ctx = canvas.getContext('2d')
ctx.scale(2, 2)
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const clock = new Intl.DateTimeFormat('en-CA', {
  hour: '2-digit', hourCycle: 'h23', timeZone: 'America/Toronto'
})
const preview = new URLSearchParams(location.search).get('hour')
const hour = () => /^(?:[01]?\d|2[0-3])$/.test(preview) ? Number(preview) : Number(clock.format(new Date()))
const params = new URLSearchParams(location.search)
const demoMode = params.get('demo') === '1'
// `?calm=1` keeps the room still: no idle gags, no particles, no thought bubbles, no stirring
// pets. People still walk, hand papers over and hop when a run is done. The system's reduced
// motion setting switches the same things off, and the walking with them. (See `calmRoom` and
// the "Whimsy" section of anim.js.)
const calm = calmRoom(location.search)
const fallbackRoster = [
  { id: 'kasey', label: 'Kasey', model: null, prop: 'Clipboard' },
  { id: 'builder', label: 'Builder', model: 'Fable', prop: 'Monitor' },
  { id: 'writer', label: 'Writer', model: 'Sonnet', prop: 'Typewriter' },
  { id: 'researcher', label: 'Researcher', model: 'Opus', prop: 'Books and magnifier' },
  { id: 'deep-researcher', label: 'Deep Researcher', model: 'Fable', prop: 'Candle, globe and star chart' },
  { id: 'artist', label: 'Artist', model: 'Sonnet', prop: 'Easel' },
  { id: 'composer', label: 'Composer', model: 'Sonnet', prop: 'Keyboard' },
  { id: 'codex', label: 'Codex', model: 'Astra/Sol', prop: 'Terminal' }
]
let snapshot = {}
let scene = null
let cursor = null
let queued = []          // effects waiting for the next tick
let last = performance.now()
let hits = []            // clickable boxes from the last render: { x, y, w, h, key }
let petHits = []         // and the pets': { x, y, w, h, pet }, 'cat' or 'dog'
let pointer = null       // the mouse over the room, in room pixels: [x, y]
let hover = null         // the pet under it in the last render, which shows its name
const petButtons = []    // the panel's two: { who, button, status, c, words }
let roster = []
let panel = null
let assets = null
const images = new Map()
const icons = new Map()

function drawIcon(id, icon) {
  icons.set(id, icon)
  const target = icon.getContext('2d')
  target.clearRect(0, 0, 16, 24)
  drawSprite('character', id, 'idle', 0, 'down', 0, 0, target)
}

if (params.get('procedural') !== '1') {
  CrewAssets.load(manifest => {
    assets = manifest
    CrewCottageAudio.setSources(assets.audio)
  }, (path, image) => {
    images.set(path, image)
    for (const [id, icon] of icons) {
      if (assets.characters[id]?.image === path) drawIcon(id, icon)
    }
    drawPetIcons()
    if (scene) render()
  })
}

// Beside the panel on a wide page, where it also has to fit under the header without scrolling;
// else the full width less the page padding and the frame. The width is the page's own, not
// `innerWidth`: on a phone that one grows with whatever is too wide for the screen. There the
// padding also keeps clear of a notch, so the room takes what its column has left (12 is the frame).
const besidePanel = matchMedia('(min-width: 960px)')
function resize() {
  const wide = besidePanel.matches
  const page = document.documentElement.clientWidth
  const column = (canvas.parentElement?.clientWidth ?? page - 24) - 12
  const { width, height } = roomSize(wide ? page - 372 : column, wide ? innerHeight - 120 : undefined)
  canvas.style.width = width + 'px'
  canvas.style.height = height + 'px'
}
resize()
addEventListener('resize', resize)

const ink = '#543338', wood = '#955033', honey = '#e69451', light = '#ffcd83'
const paper = '#fff1cb', leaf = '#467357', dark = '#263f42', gold = '#ffbf46'
function brush(c, left = 0, top = 0) {
  return (color, x, y, w = 1, h = 1) => {
    c.fillStyle = color
    c.fillRect(left + x, top + y, w, h)
  }
}
const r = brush(ctx)

function tile(name, x, y) {
  return drawSprite('tile', name, null, 0, null, x, y)
}

// Logical [width, height] of a tile's art once it has loaded, else null.
function tileSize(name) {
  const sprite = CrewAssets.lookup(assets, images, 'tile', name)
  return sprite ? [sprite.rect[2] / assets.scale, sprite.rect[3] / assets.scale] : null
}

// Draws only rows `from` to `to` (logical, from the tile's top) of a tile's art.
function tileRows(name, x, y, from, to) {
  const sprite = CrewAssets.lookup(assets, images, 'tile', name)
  if (!sprite) return false
  const [sx, sy, sw] = sprite.rect, k = assets.scale
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(sprite.image, sx, sy + from * k, sw, (to - from) * k, x, y + from, sw / k, to - from)
  return true
}

// One small off-screen cell, at the canvas's own two-to-one, for anything drawn in slices.
// Made the first time it is wanted and then reused. Returns its cleared context.
let cell = null, cellCtx = null
function freshCell() {
  if (!cell) {
    cell = document.createElement('canvas')
    cell.width = cell.height = 96
    cellCtx = cell.getContext('2d')
    cellCtx.scale(2, 2)
  }
  cellCtx.clearRect(0, 0, 48, 48)
  cellCtx.imageSmoothingEnabled = false
  return cellCtx
}
// Copies rows `from` to `to` of the cell's first `w` columns to the room, with `from` at `top`.
function cellRows(w, from, to, x, top) {
  if (to <= from) return
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(cell, 0, from * 2, w * 2, (to - from) * 2, x, top, w, to - from)
}

// A tile's art with a small change, all in whole logical pixels: `move` [x, y, w, h, dx, dy]
// shifts a part of it, `tall` is a row above which everything stands one pixel higher.
// Returns false, having drawn nothing, without the art.
function tilePose(name, x, y, { move, tall }) {
  if (!move && !tall) return tile(name, x, y)
  const sprite = CrewAssets.lookup(assets, images, 'tile', name)
  if (!sprite) return false
  const [sx, sy, sw, sh] = sprite.rect, k = assets.scale
  const w = sw / k, h = sh / k
  const c = freshCell()
  c.drawImage(sprite.image, sx, sy, sw, sh, 0, 0, w, h)
  if (move) {
    const [mx, my, mw, mh, dx, dy] = move
    c.clearRect(mx, my, mw, mh)
    c.drawImage(sprite.image, sx + mx * k, sy + my * k, mw * k, mh * k, mx + dx, my + dy, mw, mh)
  }
  if (tall) {
    cellRows(w, 0, tall, x, y - 1)
    cellRows(w, tall - 1, h, x, y + tall - 1)
  } else cellRows(w, 0, h, x, y)
  return true
}

function windowPane(x, night, twilight) {
  if (tile(night ? 'window_night' : 'window_day', x - 2, 6)) return
  const p = brush(ctx, x, 6)
  p(wood, 0, 0, 42, 33)
  p(honey, 1, 1, 40, 31)
  p(night ? '#364477' : twilight ? '#f79281' : '#86cddd', 3, 3, 36, 27)
  if (night) {
    p(paper, 29, 6, 5, 5)
    p('#364477', 28, 5, 4, 5)
    for (const a of [6, 10, 15, 24, 36]) p(paper, a, 5 + a * 7 % 10)
  } else {
    p(paper, 7, 10, 10, 2)
    p(paper, 10, 8, 5, 2)
    p('#fff5ae', 27, 6, 6, 6)
  }
  for (let a = 3; a <= 35; a += 4) {
    const b = 18 + a * 5 % 7
    p(night ? dark : '#71a271', a, b, 4, 30 - b)
    p(night ? '#34505a' : leaf, a, b + 4, 4, 26 - b)
  }
  p(wood, 20, 2, 2, 28)
  p(wood, 3, 15, 36, 2)
  p(light, -2, 31, 46, 2)
  p(wood, -2, 33, 46, 2)
  for (const edge of [0, 37]) {
    p('#b54f41', edge, 1, 5, 29)
    p('#ed8060', edge + 1, 1, 2, 28)
    p(gold, edge, 18, 5, 2)
  }
}

// The rug lies under the meeting table and shows all round it. Art made to the smaller rug of
// the old room would vanish under the table, so only the current footprint is drawn.
function rug() {
  const w = 192, h = 92
  const x = layout.rug.x - w / 2, y = layout.rug.y - h / 2
  if (tileSize('rug')?.join() === w + ',' + h && tile('rug', x, y)) return
  // Woven rug with a fringe at each end
  const p = brush(ctx, x, y)
  for (let b = 2; b < h - 2; b += 3) p(paper, 0, b, w, 1)
  p('#993f39', 4, 0, w - 8, h)
  p('#ffba78', 7, 3, w - 14, h - 6)
  p('#c55c45', 9, 5, w - 18, h - 10)
  for (let a = 17; a < w - 17; a += 12) {
    for (const b of [10, h - 11]) {
      p(light, a, b - 2, 2, 5)
      p(light, a - 2, b, 6, 1)
    }
  }
}

function room(night, twilight) {
  if (!tile('wall', 0, 0)) {
    r('#f8dfad', 0, 0, W, 48)
    for (let x = 0; x < W; x += 8) r('#efd29f', x, 0, 1, 43)
    r(wood, 0, 0, W, 4)
    r(honey, 0, 3, W, 1)
    r(wood, 0, 42, W, 6)
    r(honey, 0, 43, W, 2)
  }
  if (!tile('floor', 0, 48)) {
    r('#ac603e', 0, 48, W, H - 48)
    for (let y = 49; y < H; y += 8) {
      for (let x = -((y * 3) % 40); x < W; x += 40) {
        r(['#da8955','#e29a62','#e09259'][(x + y + 100) % 3], x, y, 39, 7)
        r('#efa86b', x, y, 39, 1)
        r('#cb794e', x + 4, y + 4, 7 + (x + 50) % 12, 1)
        r('#edaa71', x + 26, y + 2, 9, 1)
      }
    }
  }
  for (const x of layout.wall.windows) windowPane(x, night, twilight)
  chalkboard()
  const cork = layout.wall.corkboard
  if (!tile('corkboard', cork.x, cork.y)) {
    const p = brush(ctx, cork.x, cork.y)
    p(wood, 0, 0, 76, 33)
    p('#c67b47', 2, 2, 72, 29)
    for (let i = 0; i < 5; i++) {
      const x = 6 + i * 13, y = 5 + i * 5 % 10
      p(i % 2 ? '#ffda73' : paper, x, y, 10, 13)
      p('#bb4735', x + 4, y, 2, 2)
      p('#cc9f75', x + 2, y + 5, 6, 1)
      p('#cc9f75', x + 2, y + 8, 4, 1)
    }
  }
  const x = layout.door[0] * 16 - 6
  if (!tile('door', x, 6)) {
    r(ink, x, 6, 28, 42)
    r(wood, x + 2, 8, 24, 40)
    r('#558372', x + 4, 10, 20, 37)
    for (const y of [13, 30]) {
      r(dark, x + 7, y, 14, 14)
      r('#719883', x + 8, y + 1, 13, 13)
    }
    r(gold, x + 20, 27, 3, 3)
  }
  rug()
}

// ---- The meeting table ----

// [left, right) of an octagon `w` wide and `h` tall whose corners are cut by `cx` and `cy`, at row y.
function octagon(y, w, h, cx, cy) {
  if (y < 0 || y >= h) return null
  const d = y < cy ? cy - y : y >= h - cy ? y - (h - cy) + 1 : 0
  const inset = Math.ceil(d * cx / cy)
  return [inset, w - inset]
}
const shifted = (span, dx) => span && [span[0] + dx, span[1] + dx]
// What is left of the spans once `cut` is taken out.
function without(spans, cut) {
  if (!cut) return spans
  return spans.flatMap(([a, b]) => [[a, Math.min(b, cut[0])], [Math.max(a, cut[1]), b]]).filter(([a, b]) => b > a)
}

// The procedural table, rows `from` to `to` of its 144 by 72 footprint: an octagonal ring seen
// from the front and above, ten pixels tall, open at the gate.
const rim = row => octagon(row, 144, 62, 42, 18)
function meetingTable(from, to) {
  const { x, y, gate } = layout.table
  const p = brush(ctx, x, y)
  const gap = [gate.x - x, gate.x - x + gate.w]
  for (let row = from; row < to; row++) {
    const open = row >= gate.y - y ? gap : null
    const top = rim(row), apron = rim(row - 10)
    const hole = shifted(octagon(row - 19, 64, 27, 12, 6), 40)
    const well = shifted(octagon(row - 18, 66, 29, 13, 7), 39)      // the hole and its edge
    const floor = shifted(octagon(row - 29, 64, 27, 12, 6), 40)     // the hole, where the floor shows
    const draw = (spans, color) => { for (const [a, b] of without(spans, open)) p(color, a, row, b - a, 1) }
    if (apron) {
      draw(without([apron], top), rim(row - 9) ? wood : ink)
      for (const edge of [apron[0], apron[1] - 1]) draw(without([[edge, edge + 1]], top), ink)
    }
    if (top) {
      draw(without([top], hole), ink)
      const inner = shifted(octagon(row - 1, 142, 60, 41, 17), 1)
      if (inner) {
        // Planks, a lighter band inside the far edge and a worn one inside the near edge.
        const edge = !octagon(row - 2, 140, 58, 41, 17) ? light : !octagon(row, 142, 60, 41, 17) ? '#c98a52' : null
        draw(without([inner], well), edge ?? (row % 9 === 4 ? '#d99a5c' : '#e7ae70'))
      }
    }
    // Inside the hole: the far rim's inner wall, then the floor.
    if (hole) draw(without([hole], floor), '#7d4129')
    // The cut ends of the rim at the gateway.
    if (open) for (const edge of [gap[0] - 1, gap[1]]) p(ink, edge, row, 1, 1)
  }
}

// The flap that closes the gateway: its top, then its front.
function gateFlap(open) {
  const { gate } = layout.table
  const p = brush(ctx, gate.x, gate.y)
  if (open) {
    // Swung back into the hole on its hinges, seen edge on; the near rim hides its foot.
    p(ink, -3, -14, 4, 15)
    p('#f0bd82', -2, -13, 2, 14)
    p(gold, -2, -6, 2, 2)
    return
  }
  if (tile('meeting_gate', gate.x, gate.y)) return
  p(ink, 0, 0, 24, 26)
  p('#f0bd82', 1, 1, 22, 15)
  p(light, 1, 1, 22, 1)
  p('#c98a52', 1, 14, 22, 1)
  p(wood, 1, 16, 22, 9)
  p('#a65e3f', 3, 18, 18, 5)
  for (const b of [3, 10]) p(gold, 1, b, 2, 3)
  p(gold, 19, 19, 2, 2)
}

function plant(x, y) {
  if (tile('plant', x - 9, y - 27)) return
  const p = brush(ctx, x, y)
  p(wood, -5, -8, 10, 8)
  p('#d46a42', -4, -8, 7, 7)
  p(light, -6, -9, 12, 2)
  p(dark, -1, -22, 2, 13)
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const a = side * (6 - i * 2), b = -15 - i * 5 + side
      p(leaf, a - 3, b, 7, 5)
      p('#91ae54', a - 2, b - 1, 5, 2)
    }
  }
}

function lamp(x, y, glow, lit) {
  const p = brush(ctx, x, y)
  if (glow) {
    for (const a of [20, 15, 10]) {
      p('#ffcc5422', -a, -a - 13, 2 * a, 2 * a)
    }
    return
  }
  if (tile(lit ? 'lamp_on' : 'lamp_off', x - 6, y - 18)) return
  p(ink, -4, -2, 9, 2)
  p(wood, -1, -12, 3, 10)
  p(gold, -6, -14, 13, 5)
  p(light, -4, -18, 9, 5)
  p('#fff4aa', -5, -13, 11, 3)
}

// Khione, the white Persian. Both frames share her ear flick and stretch.
function cat(x, y, blink, pet) {
  const { ear, seam } = layout.cat
  const name = blink && tileSize('cat_blink') && tileSize('cat') ? 'cat_blink' : 'cat'
  if (tilePose(name, x - 2, y - 3, { tall: pet?.tall && seam })) {
    // A flick: the ear's tip stands a pixel higher for a moment, in the art's own outline colour.
    if (pet?.ear) brush(ctx, x - 2 + ear[0], y - 3 + ear[1] - (pet.tall ? 1 : 0))('#495563', 0, -1)
    return
  }
  const p = brush(ctx, x - 2, y - 3)
  const fur = '#d7e9e3', shade = '#d2d4d6', pink = '#f087a3'
  // Green bolster bed, with the front rim peeking out below her paws.
  p(dark, 2, 5, 19, 9)
  p(dark, 0, 7, 23, 5)
  p(leaf, 1, 7, 21, 5)
  p(leaf, 3, 6, 17, 7)
  p('#85a778', 3, 12, 17)

  // The back rises behind the ruff. The plume curls in towards her front paws.
  const up = pet?.tall ? 1 : 0
  p(shade, 10, 4 - up, 10, 7 + up)
  p(fur, 11, 3 - up, 8, 6 + up)
  p(paper, 13, 2 - up, 4)
  p(paper, 12, 3 - up, 6, 2)
  p(shade, 18, 6, 3, 4)
  p(fur, 19, 6, 2, 4)
  p(fur, 15, 9, 5, 2)
  p(fur, 13, 10, 5, 2)
  p(paper, 20, 7, 2, 2)
  p(paper, 17, 9, 4)
  p(paper, 14, 10, 4)
  p(paper, 13, 9, 2)

  // Small tufted ears, broad cheeks and a short muzzle.
  for (const left of [4, 10]) {
    const top = left === 10 && pet?.ear ? 0 : 1
    p(fur, left, top, 3, 4 - top)
    p(paper, left === 4 ? 4 : 12, top)
    p('#f7b3c5', left + 1, top + 1)
  }
  p(shade, 4, 5, 10, 5)
  p(fur, 5, 3, 7, 8)
  p(fur, 3, 4, 11, 5)
  p(fur, 2, 6, 13, 2)
  p(fur, 2, 9, 3)
  p(fur, 12, 9, 2)
  p(paper, 6, 2, 5, 2)
  p(paper, 4, 4, 9, 2)
  p(paper, 5, 7, 7, 2)
  for (const left of [5, 10]) {
    if (blink) p(ink, left, 6, 2)
    else {
      p('#4f9d5d', left, 5, 2, 2)
      p(dark, left === 5 ? 6 : 10, 5, 1, 2)
    }
    p(paper, left, 10, 2, 2)
  }
  p(pink, 8, 7)
  p('#8f959d', 7, 8)
  p('#8f959d', 9, 8)
}

const props = {
  builder: ['prop_monitor', 9, -15], codex: ['prop_terminal', 9, -15],
  writer: ['prop_typewriter', 9, -15], researcher: ['prop_books', 9, -12],
  'deep-researcher': ['prop_candle_globe', -24, -16],
  artist: ['prop_easel', 9, -22], composer: ['prop_keyboard', 9, -9]
}

function chair(x, y) {
  if (tile('chair', x, y)) return
  const p = brush(ctx, x, y)
  p(ink, 0, 0, 16, 16)
  p(leaf, 1, 1, 14, 12)
  p('#85a778', 2, 2, 12, 2)
}

function desk(id, x, y) {
  const w = 28
  const p = brush(ctx, x, y)
  if (!tile('desk', x - w - 2, y - 8)) {
    p('#63303955', -w - 2, 4, 2 * w + 4, 12)
    for (const a of [-w + 2, w - 7]) {
      p(ink, a, 4, 5, 11)
      p(wood, a + 1, 6, 3, 7)
    }
    p(ink, -w, -8, 2 * w, 16)
    p(wood, 1 - w, -7, 2 * w - 2, 14)
    p('#c77d4c', 1 - w, -7, 2 * w - 2, 10)
    p(light, 1 - w, 3, 2 * w - 2, 1)
    p('#a65e3f', 1 - w, -3, 2 * w - 2, 1)
  }
  if (id === 'visitor') {
    p(paper, 12, -6, 10, 6)
    return
  }
  // A mug on the opposite end of each desk
  p(ink, -22, -6, 6, 6)
  p(paper, -21, -5, 5, 4)
  p(paper, -16, -4, 2, 2)
  p(wood, -20, -5, 3, 1)
  if (props[id]) {
    const [name, dx, dy] = props[id]
    if (tile(name, x + dx, y + dy)) return
  }
  switch (id) {
    case 'builder':
    case 'codex':
      p(dark, 15, -6, 4, 6)
      p(ink, 10, -2, 14, 2)
      p(id === 'codex' ? '#848596' : dark, 9, -15, 17, 12)
      p('#193545', 10, -14, 15, 9)
      if (id === 'codex') {
        p('#91efaa', 12, -12, 2, 1)
        p('#91efaa', 14, -11)
        p('#91efaa', 12, -10, 2, 1)
        p('#91efaa', 16, -10, 5, 1)
      } else {
        p('#74c9c5', 11, -13, 12, 2)
        p('#f8bb58', 12, -10, 5, 3)
        p(paper, 18, -10, 4, 1)
      }
      break
    case 'writer':
      p(paper, 12, -15, 11, 10)
      p(wood, 14, -13, 7, 1)
      p(wood, 14, -11, 5, 1)
      p(ink, 9, -9, 17, 3)
      p(dark, 10, -6, 15, 7)
      for (let a = 12; a < 24; a += 3) {
        p(paper, a, -5, 2, 1)
        p(paper, a, -3, 2, 1)
      }
      break
    case 'researcher':
      for (let i = 0; i < 3; i++) {
        p([leaf, '#b14447', dark][i], 13 + i % 2, -4 - 4 * i, 12, 4)
        p(paper, 15 + i % 2, -3 - 4 * i, 10, 2)
      }
      p(ink, 9, -10, 7, 7)
      p('#9adadb', 10, -9, 5, 5)
      for (let a = 0; a < 5; a++) p(ink, 14 + a, -5 + a, 2, 2)
      break
    case 'deep-researcher':
      p('#3f4168', -24, -15, 13, 14)
      for (const a of [0, 4, 7, 9]) p(paper, -23 + a, -12 + a * 3 % 8)
      p(paper, -19, -10, 3, 7)
      p(gold, -19, -13, 2, 3)
      p(ink, 16, -7, 3, 6)
      p(ink, 12, -1, 11, 2)
      p('#4989ab', 11, -14, 13, 9)
      p('#4989ab', 13, -16, 9, 13)
      p('#a3bd6f', 12, -13, 6, 4)
      p('#a3bd6f', 16, -10, 3, 5)
      p('#a3bd6f', 20, -12, 4, 3)
      break
    case 'artist':
      p(wood, 16, -22, 3, 21)
      for (const a of [11, 22]) p(ink, a, -10, 2, 12)
      p(paper, 10, -19, 15, 15)
      p('#79bed2', 11, -18, 13, 9)
      p(gold, 18, -17, 4, 4)
      p(leaf, 11, -11, 8, 6)
      p('#8ab867', 16, -9, 8, 4)
      p(wood, 9, -4, 17, 2)
      break
    case 'composer':
      p(dark, 9, -9, 18, 10)
      p(paper, 10, -6, 16, 6)
      for (let a = 11; a < 26; a += 2) p(dark, a, -6, 1, a % 6 === 3 ? 6 : 4)
      p(gold, 11, -8, 4, 1)
  }
}

// Shared pose geometry. All sprite coordinates fit a 16 by 24 cell.
function character(id, c, x, y, pose, frame, direction, hair, shirt, skin, features) {
  const walk = pose === 'walk', sit = pose === 'sit', cheer = pose === 'celebrate'
  const step = walk ? [0, 1, 0, -1][frame % 4] : 0
  const bob = sit ? 1 : cheer ? 1 - frame % 2 : frame % 2
  const p = brush(c, x, y + bob)
  const back = direction === 'up'
  const turn = direction === 'left' ? -1 : direction === 'right' ? 1 : 0
  const pants = id === 'kasey' ? '#bd956d' : dark
  const shoes = id === 'kasey' ? hair : ink
  for (const side of [-1, 1]) {
    const a = side < 0 ? 4 : 9
    const foot = (sit ? 19 : 22) - bob - (step === side ? 2 : 0)
    p(pants, a, 17, 3, foot - 16)
    p(shoes, a + turn, foot, 3, 2)
    const arm = side < 0 ? 2 : 12
    const hand = cheer ? 8 + frame % 2 : 17 + side * step
    p(shirt, arm, Math.min(hand, 13), 2, Math.abs(hand - 13) + 1)
    if (!sit) p(skin, arm, hand, 2, 2)
  }
  p(shirt, 4, 12, 8, 7)
  p(hair, 2, 4, 12, 7)
  p(hair, 4, 3, 8, 2)
  p(skin, 3 + turn, 6, 10, 6)
  p(skin, 5 + turn, 12, 6, 1)
  p(hair, 3, 5, 10, 2)
  p(hair, 3, 7, 2, 2)
  if (back) p(hair, 3, 6, 10, 7)
  else {
    for (const a of [5, 10]) p('#301f2b', a + turn * 2, 8, 1, cheer ? 1 : 2)
    p('#ac5345', 7 + turn * 2, 11, 2, 1)
  }
  features(p, back, turn)
  if (sit && !back) {
    p(skin, 4, 16 + frame % 2, 2, 2)
    p(skin, 10, 17 - frame % 2, 2, 2)
  }
}

const tan = '#d88a60', peach = '#ffc593', brown = '#a96143'
const characters = {
  kasey(c, x, y, pose, frame, direction) {
    const hair = '#1c1b20'
    character('kasey', c, x, y, pose, frame, direction, hair, '#38363d', peach, (p, back, turn) => {
      // The raised part of the sweep follows the turn.
      const sweep = turn < 0 ? -1 : 1
      p(hair, 4, 2, 8, 3)
      p(hair, 6 + sweep, 1, 5, 2)
      p('#34313a', 5 + sweep, 2, 4, 1)
      if (back) return

      const face = turn * 2
      for (const eye of [5 + face, 10 + face]) {
        p(paper, eye, 7, 2, 1)
        p(paper, eye - 1, 8, 1, 2)
        p(paper, eye + 2, 8, 1, 2)
        p(paper, eye, 10, 2, 1)
      }
      p(paper, 8 + face, 8)
      p(hair, 7 + turn, 13, 2, 6)
      p(wood, 9, 14, 6, 7)
      p(paper, 10, 15, 4, 5)
      p(dark, 11, 14, 2, 2)
    })
  },
  builder(c, x, y, pose, frame, direction) {
    character('builder', c, x, y, pose, frame, direction, '#d65324', '#3674b7', peach, p => {
      p('#ff852e', 3, 3, 9, 2)
      p('#ff852e', 5, 2, 3, 2)
      p(wood, 3, 17, 10, 2)
      p(gold, 7, 17, 2, 2)
      p(honey, 3, 17, 3, 3)
    })
  },
  writer(c, x, y, pose, frame, direction) {
    character('writer', c, x, y, pose, frame, direction, '#261e2b', '#8c3046', brown, (p, back) => {
      p('#261e2b', 5, 0, 6, 4)
      p(honey, 5, 3, 6, 1)
      p(gold, 2, 11, 1, 2)
      if (!back) p(paper, 7, 13, 2, 5)
    })
  },
  researcher(c, x, y, pose, frame, direction) {
    character('researcher', c, x, y, pose, frame, direction, '#abb2b4', '#d79b23', tan, (p, back, turn) => {
      p('#e3dcd0', 3, 3, 8, 2)
      if (!back) {
        p(dark, 3 + turn, 8, 10, 1)
        for (const a of [3 + turn, 9 + turn]) {
          p(dark, a, 7, 4, 4)
          p('#bde5dc', a + 1, 8, 2, 2)
        }
      }
    })
  },
  'deep-researcher'(c, x, y, pose, frame, direction) {
    character('deep-researcher', c, x, y, pose, frame, direction, '#603880', '#147877', peach, (p, back) => {
      for (const a of [1, 13]) {
        p('#603880', a, 5, 2, 14)
        p('#9753af', a, 6, 1, 10)
      }
      p('#147877', 3, 18, 10, 3)
      if (back) p('#603880', 3, 9, 10, 9)
      else p(gold, 7, 13, 2, 2)
    })
  },
  artist(c, x, y, pose, frame, direction) {
    character('artist', c, x, y, pose, frame, direction, '#f087a3', paper, tan, p => {
      for (const a of [1, 13]) p('#f087a3', a, 6, 2, 7)
      p('#bd2936', 1, 2, 12, 3)
      p('#e6433f', 3, 1, 8, 2)
      p('#bd2936', 7, 0, 2, 1)
      for (const b of [14, 16, 18]) p(dark, 4, b, 8, 1)
    })
  },
  composer(c, x, y, pose, frame, direction) {
    character('composer', c, x, y, pose, frame, direction, '#5a3023', '#838437', brown, p => {
      for (const a of [1, 4, 7, 10]) p('#663829', a, a % 2 + 2, 4, 4)
      p(dark, 3, 2, 10, 1)
      for (const a of [0, 13]) {
        p(dark, a, 6, 3, 6)
        p(gold, a + 1, 7, 1, 4)
      }
    })
  },
  codex(c, x, y, pose, frame, direction) {
    character('codex', c, x, y, pose, frame, direction, '#86a3af', '#a4cad1', '#668694', (p, back, turn) => {
      p(dark, 7, 1, 2, 3)
      p(gold, 7, 0, 2, 2)
      p('#d7e9e3', 1, 3, 14, 10)
      p('#638191', 5, 15, 6, 3)
      if (back) return
      p('#17354a', 2 + turn, 5, 12, 7)
      for (const a of [5, 10]) p('#70ffe3', a + turn * 2, 7, 1, 2)
      p('#70ffe3', 7 + turn, 10, 2, 1)
    })
  },
  visitor(c, x, y, pose, frame, direction) {
    character('visitor', c, x, y, pose, frame, direction, '#6f5a4c', '#8f959d', tan, (p, back) => {
      // Grey hoodie with the hood down, and a lanyard with a badge.
      p('#737981', 3, 12, 10, 2)
      if (back) return p('#737981', 4, 10, 8, 4)
      for (const a of [6, 9]) p('#2f8f86', a, 13, 1, 3)
      p(paper, 6, 16, 4, 3)
      p(dark, 7, 17, 2, 1)
    })
  }
}

// A second pair of hands when one desk has two or more runs: [hair, shirt, skin].
const helperLooks = {
  builder: ['#d65324', '#3674b7', peach], writer: ['#261e2b', '#8c3046', brown],
  researcher: ['#abb2b4', '#d79b23', tan], 'deep-researcher': ['#603880', '#147877', peach],
  artist: ['#f087a3', paper, tan], composer: ['#5a3023', '#838437', brown],
  codex: ['#d7e9e3', '#a4cad1', '#17354a'], visitor: ['#6f5a4c', '#8f959d', tan]
}
function helper(id, x, y, frame) {
  const [hair, shirt, skin] = Object.hasOwn(helperLooks, id) ? helperLooks[id] : helperLooks.visitor
  const p = brush(ctx, x, y + frame % 2)
  p(hair, 1, 0, 6, 2)
  p(skin, 1, 2, 6, 3)
  for (const a of [2, 5]) {
    p(id === 'codex' ? '#70ffe3' : '#301f2b', a, 3)
    p(dark, a, 9, 2, 3 - frame % 2)
  }
  p(shirt, 0, 5, 8, 4)
  p(paper, 3, 6 + frame % 2, 3, 2)
}

function sheet(x, y) {
  const p = brush(ctx, x, y)
  p('#63303977', 1, 1, 5, 6)
  p(paper, 0, 0, 5, 6)
  p('#cc9f75', 1, 1, 3, 1)
  p('#cc9f75', 1, 3, 2, 1)
}

function puff(x, y, frame) {
  const p = brush(ctx, x, y - frame * 2)
  p('#d2d4d6', 2 - frame, 4, 4, 3)
  p('#aeb2b6', 7 + frame, 5, 3, 3)
  if (frame < 3) p('#d2d4d6', 5, 1 - frame, 3, 2)
}

function alertMark(x, y) {
  const p = brush(ctx, x, y)
  p(ink, 0, 0, 5, 10)
  p('#e8473a', 1, 1, 3, 5)
  p('#e8473a', 1, 7, 3, 2)
  p('#ff9c86', 1, 1, 1, 2)
}

// Three by five lettering keeps even the longest name on the pixel grid.
const glyphs = new Map(Object.entries({
  A:'25755', B:'65656', C:'34443', D:'65556', E:'74647', F:'74644',
  G:'34553', H:'55755', I:'72227', J:'11152', K:'55655', L:'44447',
  M:'57755', N:'57775', O:'25552', P:'65644', Q:'25573', R:'65655',
  S:'34216', T:'72222', U:'55557', V:'55552', W:'55775', X:'55255',
  Y:'55222', Z:'71247', ' ':'00000',
  0:'75557', 1:'26227', 2:'71747', 3:'71717', 4:'55711',
  5:'74717', 6:'74757', 7:'71122', 8:'75757', 9:'75717',
  '.':'00002', ',':'00024', ':':'02020', ';':'02024', '!':'22202', '?':'71202',
  '+':'02720', '-':'00700', '_':'00007', '/':'11244', '\\':'44211', '|':'22222',
  '(':'12221', ')':'42224', '[':'64446', ']':'31113', '<':'12421', '>':'42124',
  "'":'22000', '"':'55000', '`':'42000', '*':'05250', '#':'57575', '=':'07070',
  '%':'51245', '&':'25256', '@':'75745', '~':'03600', '$':'36736', '…':'00005'
}))
const letters = text => Array.from(String(text).toUpperCase())
// `size` is the side of one dot in logical pixels: 1, or 0.5 for one pixel of the 2x backing store.
function write(text, x, y, color, size = 1) {
  letters(text).forEach((letter, i) => {
    const rows = glyphs.get(letter) ?? glyphs.get('?')
    for (let j = 0; j < 5; j++) {
      for (let k = 0; k < 3; k++) {
        if (rows[j] & (4 >> k)) r(color, x + (i * 4 + k) * size, y + j * size, size, size)
      }
    }
  })
}
// A name plate centred on `x`, kept whole inside the room.
function label(text, x, y, chosen) {
  const left = Math.max(2, Math.min(W - 3 - textWidth(text), x - letters(text).length * 2))
  const top = Math.max(2, Math.min(H - 8, y))
  r('#432932ed', left - 2, top - 2, textWidth(text) + 4, 9)
  write(text, left, top, chosen ? gold : paper)
}

// One line of speech over a head. `cx` is the speaker's middle, `bottom` the tail's root.
// `thought` (whimsy) marks the two ways of working without a tool: { kind: 'think', step }
// makes it a thought with up to three dots after the words, { kind: 'wait', step } says
// "waiting" beside a running hourglass.
function bubble(line, cx, bottom, thought) {
  const edge = line.dim ? '#7d7377' : ink, fill = line.dim ? '#b9b3a8' : paper
  const text = thought?.kind === 'wait' ? 'waiting' : line.text
  const wide = textWidth(text)
  const w = wide + 6 + (thought ? 7 : 0)
  const x = Math.max(1, Math.min(W - 1 - w, Math.round(cx - w / 2)))
  const y = bottom - 9
  r(edge, x + 1, y, w - 2, 9)
  r(edge, x, y + 1, w, 7)
  r(fill, x + 1, y + 1, w - 2, 7)
  if (thought?.kind === 'think') {
    // Two puffs instead of a tail.
    r(edge, cx - 1, bottom + 1, 3, 3)
    r(fill, cx, bottom + 2, 1, 1)
    r(edge, cx + 2, bottom + 4, 1, 1)
  } else {
    r(edge, cx - 1, bottom, 3, 1)
    r(edge, cx, bottom + 1, 1, 1)
    r(fill, cx - 1, bottom - 1, 3, 1)
  }
  write(text, x + 3, y + 2, line.dim ? '#6a5f63' : ink)
  const p = brush(ctx, x + wide + 5, y + 2)
  if (thought?.kind === 'think') for (let i = 0; i < thought.step; i++) p(ink, i * 2, 4)
  if (thought?.kind === 'wait') {
    // The sand is in the top glass, then falling, then in the bottom one.
    p(ink, 0, 0, 5, 1)
    p(ink, 0, 4, 5, 1)
    for (const a of [1, 3]) for (const b of [1, 3]) p(ink, a, b)
    p(ink, 2, 2)
    if (thought.step < 2) p(gold, 2, 1)
    if (thought.step === 1) p(gold, 2, 2)
    if (thought.step > 0) p(gold, 2, 3)
  }
}

// Kasey's list of projects, to the right of his head: it lies over the empty table top there.
const dots = { busy: '#4f9d5d', idle: '#b9a98f', alert: '#e8473a' }
function projects(list, x, y) {
  const rows = list.lines.map(line => line.text).concat(list.more ? ['+' + list.more] : [])
  const w = Math.max(...rows.map(textWidth)) + 11
  const h = rows.length * 7 + 3
  const left = Math.min(x, W - 1 - w)
  r(ink, left + 1, y, w - 2, h)
  r(ink, left, y + 1, w, h - 2)
  r(paper, left + 1, y + 1, w - 2, h - 2)
  r(ink, left - 1, y + 5, 1, 3)
  r(ink, left - 2, y + 6, 1, 1)
  r(paper, left, y + 5, 1, 3)
  rows.forEach((row, i) => {
    const line = list.lines[i]
    if (line) r(dots[line.dot] ?? dots.idle, left + 3, y + 3 + i * 7, 3, 3)
    write(row, left + 8, y + 2 + i * 7, ink)
  })
}

// Today's counts in chalk. The lettering is laid out by `boardLayout` to stay on the slate of
// whichever board is on the wall: the art's footprint decides which slate that is.
const chalk = {
  builder: '#8fbdf0', writer: '#f09aae', researcher: '#f4c95d', 'deep-researcher': '#79d6cd',
  artist: '#f7b3c5', composer: '#cfd078', codex: '#b5d8de', visitor: '#d4d4d4', total: paper
}
const chalkInk = { heading: paper, total: gold, count: paper, none: '#7f9a96' }
function boardPlace() {
  const size = tileSize('chalkboard') ?? [88, 34]
  const key = size.join('x')
  // A smaller board hangs in the middle of the space kept for the full one.
  const x = layout.wall.chalkboard.x + Math.floor((88 - size[0]) / 2)
  const y = layout.wall.chalkboard.y + Math.floor((34 - size[1]) / 2)
  return { x, y, w: size[0], h: size[1], slate: Object.hasOwn(boardSlates, key) ? boardSlates[key] : null }
}
function chalkboard() {
  const { x, y, slate } = boardPlace()
  if (!tile('chalkboard', x, y)) {
    const p = brush(ctx, x, y)
    p(ink, 0, 0, 88, 34)
    p(wood, 1, 1, 86, 32)
    p(honey, 1, 1, 86, 1)
    p(dark, 3, 3, 82, 24)
    // The chalk tray, with a stick of chalk and a duster
    p(ink, 1, 28, 86, 1)
    p(honey, 2, 29, 84, 2)
    p(paper, 60, 28, 5, 1)
    p('#7f9a96', 70, 27, 8, 2)
  }
  if (!slate) return
  const { scale, items, rule } = boardLayout({ x: x + slate.x, y: y + slate.y, w: slate.w, h: slate.h }, snapshot.board)
  if (rule) r('#fff1cb40', rule.x, rule.y, rule.w, scale)
  for (const item of items) {
    write(item.text, item.x, item.y, item.kind === 'letter' ? chalk[item.key] : chalkInk[item.kind], scale)
  }
}

// ---- Whimsy ----
// Everything here draws what the animation model asked for and decides nothing: see the
// "Whimsy" section of anim.js for what plays and when. All of it is whole pixels in colours
// the room already uses.

const cyan = '#70ffe3', steam = '#d2d4d6', steel = '#aeb2b6', faint = '#cc9f75'
const paints = ['#f087a3', '#79bed2', gold, '#8ab867']
const fleckInks = { writer: [ink, '#8c3046'], visitor: ['#2f8f86', dark] }
// The tiny drawings behind `scene.particles`: (brush at the mote, variant, whose it is).
const motes = {
  dot(p, v) { p(paints[v % paints.length]) },
  blob(p, v) { p(paints[v % paints.length], 0, 0, 2, 2) },
  fleck(p, v, who) { p((fleckInks[who] ?? fleckInks.visitor)[v % 2], 0, 0, 1, 2) },
  spark(p, v) { p(v ? paper : gold) },
  // A star about its middle: a point, a small cross, a bigger one.
  star(p, v) {
    if (v > 0) {
      p(gold, -v, 0, 2 * v + 1, 1)
      p(gold, 0, -v, 1, 2 * v + 1)
    }
    p(paper)
  },
  z(p, v) {
    const n = v ? 4 : 3
    p(paper, 0, 0, n, 1)
    p(paper, 0, n - 1, n, 1)
    for (let i = 1; i < n - 1; i++) p(paper, n - 1 - i, i)
  },
  bang(p) {
    p(gold, 0, 0, 2, 4)
    p(gold, 0, 5, 2, 1)
  },
  // A heart over a petted cat: small as it leaves her, whole as it rises.
  heart(p, v) {
    const pink = '#f087a3'
    if (!v) {
      p(pink, 0, 0, 3, 1)
      return p(pink, 1, 1)
    }
    p(pink, 0, 0, 2, 2)
    p(pink, 3, 0, 2, 2)
    p(pink, 1, 1, 3, 2)
    p(pink, 2, 3)
    p(paper, 0, 0)
  },
  // Beside a tapping foot: a line on the floor and two flecks going up, dark and pale so that
  // one of them shows on any floor.
  tap(p) {
    p(ink, 0, 2, 3, 1)
    p(paper, 3, 0)
    p(paper, 4, -1)
    p(paper, 1, 0)
  },
  note(p, v) {
    p(ink, 2, 0, 1, 4)
    p(ink, 0, 3, 2, 2)
    if (!v) return p(ink, 3, 1)
    p(ink, 2, 0, 5, 1)
    p(ink, 6, 0, 1, 4)
    p(ink, 4, 3, 2, 2)
  },
  // A wrench turning: jaws up, right, down, left.
  wrench(p, v) {
    const across = v % 2, end = v === 0 || v === 3 ? -3 : 3
    if (across) p(steam, -2, 0, 5, 1)
    else p(steam, 0, -2, 1, 5)
    for (const side of [-1, 1]) p(steel, across ? end : side, across ? side : end)
  },
  pad(p) {
    p(ink, 0, 0, 9, 9)
    p(paper, 1, 1, 7, 7)
    p(wood, 1, 0, 7, 1)
  },
  dash(p, v) { p(ink, 0, 0, v, 1) },
  pencil(p) {
    p(ink)
    p(gold, 1, -1)
    p(gold, 2, -2)
    p(paints[0], 3, -3)
  },
  ball(p) {
    p(paper, 0, 0, 2, 2)
    p(faint, 1, 1)
  },
  cloth(p) {
    p('#bde5dc', 0, 0, 3, 2)
    p(paper, 0, 0, 2, 1)
  },
  // An open book whose page lies right, stands, then lies left.
  book(p, v) {
    p('#b14447', 0, 5, 9, 1)
    p(paper, 0, 1, 9, 4)
    p(wood, 4, 1, 1, 5)
    for (const a of [1, 6]) for (const b of [2, 4]) p(faint, a, b, 2, 1)
    if (v === 1) p(paper, 4, -2, 1, 3)
    else p(light, v ? 0 : 5, 1, 4, 1)
  },
  baton(p, v) {
    for (let i = 0; i < 4; i++) p(i === 3 ? gold : paper, (v - 1) * i, -i)
  },
  light(p) {
    p(gold, 0, 0, 2, 2)
    p('#fff4aa')
  },
  signal(p, v) {
    p(cyan)
    p(cyan, v ? 1 : -1, 1)
    p(cyan, 0, 2)
  },
  steam(p, v) {
    if (v < 2) return p(steam, 0, 0, v + 1, v + 1)
    p(steam, 1, 0)
    p(steam, 0, 1)
    p(steel, 2, 1)
    p(steel, 1, 2)
  },
  tick(p) {
    p(dots.busy, 0, 1)
    p(dots.busy, 1, 2)
    p(dots.busy, 2, 1)
    p(dots.busy, 3, 0)
  },
  glyph(p, v) { p('#91efaa', 0, 0, v, 1) },
  page(p, v) {
    if (v === 1) return p(paper, 1, -1, 2, 4)
    p(paper, 0, 0, 4, 3)
    p(faint, v ? 0 : 1, v ? 2 : 1, v ? 4 : 2, 1)
  },
  // In the colour of whoever finished, with paper and gold; it turns as it falls.
  confetti(p, v, who) {
    const tall = v >= 3
    p([chalk[who] ?? chalk.visitor, paper, gold][v % 3], 0, 0, tall ? 1 : 2, tall ? 2 : 1)
  },
  // A hand waving beside the head, on the left (0, 1) or the right (2, 3).
  wave(p, v) {
    const out = v >= 2 ? 1 : -1, up = v % 2
    p(paper, up ? out : 0, -up, 2, 2)
    p(light, 3 * out + (out < 0 ? 1 : 0), 2 - 3 * up)
  }
}
function particles() {
  for (const m of scene.particles) {
    if (!Object.hasOwn(motes, m.kind)) continue
    // A brush at the mote: one pixel there unless told otherwise.
    motes[m.kind]((color, x = 0, y = 0, w = 1, h = 1) => r(color, m.x + x, m.y + y, w, h), m.v, m.who)
  }
}

// A character drawn `tweak.lift` pixels off the floor, squashed or stretched by whole rows at
// the waist (`squash` below or above zero), or with a line of light across row `scan`.
function tweaked(id, pose, frame, direction, x, y, tweak) {
  const top = y - tweak.lift, squash = tweak.squash
  if (!squash && tweak.scan == null) return drawSprite('character', id, pose, frame, direction, x, top)
  const c = freshCell()
  drawSprite('character', id, pose, frame, direction, 0, 0, c)
  if (tweak.scan != null) {
    // Only where the character is: the line takes its shape.
    c.globalCompositeOperation = 'source-atop'
    c.fillStyle = cyan
    c.fillRect(0, tweak.scan, 16, 1)
    c.globalCompositeOperation = 'source-over'
  }
  const waist = 17, n = Math.abs(squash)
  if (squash > 0) {
    // Taller: the head goes up and the rows under it show twice.
    cellRows(16, 0, waist, x, top - n)
    cellRows(16, waist - n, 24, x, top + waist - n)
  } else {
    // Shorter: the head comes down over the rows under it.
    cellRows(16, 0, waist, x, top + n)
    cellRows(16, waist + n, 24, x, top + waist + n)
  }
}

// Preserve the original 8×12 sampling before doubling a scale-1 helper.
const miniatures = new WeakMap()
function miniature(image, rect) {
  if (!miniatures.has(rect)) {
    const icon = document.createElement('canvas')
    icon.width = 8
    icon.height = 12
    const c = icon.getContext('2d')
    c.imageSmoothingEnabled = false
    c.drawImage(image, ...rect, 0, 0, 8, 12)
    miniatures.set(rect, icon)
  }
  return miniatures.get(rect)
}

// Only fully loaded, in-bounds frames replace their procedural counterpart.
function drawSprite(kind, id, pose, frame, direction, x, y, target = ctx) {
  if (kind === 'tile' || kind === 'character' || kind === 'helper') {
    const sprite = CrewAssets.lookup(assets, images, kind, id, pose, frame, direction)
    if (sprite) {
      const { image, rect } = sprite
      const [sx, sy, sw, sh] = rect
      const w = sw / assets.scale, h = sh / assets.scale
      target.imageSmoothingEnabled = false
      if (id === 'floor' || id === 'wall') {
        const bottom = id === 'wall' ? 48 : H
        for (let top = y; top < bottom; top += h) {
          for (let left = x; left < W; left += w) {
            target.drawImage(image, sx, sy, sw, sh, left, top, w, h)
          }
        }
      } else if (kind === 'helper' && assets.scale === 1) {
        target.drawImage(miniature(image, rect), x, y)
      } else if (kind === 'helper') target.drawImage(image, ...rect, x, y, 8, 12)
      else target.drawImage(image, ...rect, x, y, w, h)
      return true
    }
    if (kind === 'tile') return false
  }
  if (kind === 'character') {
    const draw = Object.hasOwn(characters, id) ? characters[id] : characters.visitor
    draw(target, x, y, pose, frame, direction)
  }
  if (kind === 'helper') helper(id, x, y, frame)
  if (kind === 'cat') cat(x, y, frame, scene?.pets.cat)
  if (kind === 'desk') desk(id, x, y)
  if (kind === 'paper') sheet(x, y)
  if (kind === 'puff') puff(x, y, frame)
  if (kind === 'alert') alertMark(x, y)
}

// ---- The pets, out of their places ----
// Khione and Oreo away from the bed and the rug: a frame of their sheet when the manifest has
// one (`pets` in public/assets/README.md), else the drawings below. Each fills a cell of 24 by
// 20 with the feet on row 18, like the sheets. WHERE they are and WHAT they do is the model's
// business (`scene.roam`, "Pets on the move" in anim.js); nothing is decided here.

const petIds = { cat: 'khione', dog: 'oreo' }
const petNames = { cat: 'Khione', dog: 'Oreo' }
const fur = '#d7e9e3', furShade = '#d2d4d6', coat = '#1c1b20'
const catInks = { w: paper, f: fur, s: furShade, g: '#4f9d5d', k: dark, p: '#f087a3', n: '#8f959d' }
const dogInks = { k: coat, w: paper, e: honey, n: ink, p: '#f087a3', s: '#34313a' }

// One letter a pixel; `flip` mirrors the rows, for the other way round.
function pixels(c, rows, inks, x, y, flip) {
  for (let j = 0; j < rows.length; j++) {
    const row = rows[j], n = row.length
    for (let i = 0; i < n; i++) {
      const letter = row[flip ? n - 1 - i : i]
      if (letter === '.') continue
      c.fillStyle = inks[letter]
      c.fillRect(x + i, y + j, 1, 1)
    }
  }
}
// Two paws under a body seen from the front or the back: one lifted on every other step.
function paws(c, color, tip, x, y, tall, gap, frame) {
  for (const side of [0, 1]) {
    const up = frame % 2 === 0 && frame / 2 === side ? 1 : 0
    c.fillStyle = color
    c.fillRect(x + side * gap, y, 2, tall - up)
    c.fillStyle = tip
    c.fillRect(x + side * gap, y + tall - up - 1, 2, 1)
  }
}
// Four legs under a body seen from the side, a pair about `front` and a pair about `hind`:
// one pair apart and the other together, all four down, then the other way round.
function legs(c, color, tip, x, y, tall, front, hind, frame) {
  for (const fore of [true, false]) {
    const apart = frame % 2 ? 2 : (frame === 0) === fore ? 3 : 1
    for (const side of [-1, 1]) {
      const left = x + (fore ? front : hind) + side * apart - (side < 0 ? 1 : 0)
      const up = apart === 3 && side < 0 ? 1 : 0
      c.fillStyle = color
      c.fillRect(left, y, 2, tall - up)
      c.fillStyle = tip
      c.fillRect(left, y + tall - up - 1, 2, 1)
    }
  }
}

const catArt = {
  side: [
    '.............ww.',
    '.f.f.........wwf',
    'wwwwf.........ff',
    'fgwwwwwwwwwwwwff',
    'pfwwffffffffffs.',
    '.ffffffffffffss.',
    '..sfffffffffss..',
    '..ssfffffffsss..'
  ],
  front: [
    '.f........f.',
    'fwf......fwf',
    'fwwwwwwwwwwf',
    'fwgkwwwwkgwf',
    'fwwwwppwwwwf',
    'sffwwwwwwffs',
    '.sffffffffsw',
    '.ssffffffssw'
  ],
  back: [
    '.f........f.',
    'fwf......fwf',
    'fwwwwwwwwwwf',
    'fwwwwwwwwwwf',
    'ffwwwwwwwwff',
    'sffffwwffffs',
    '.sfffwwfffs.',
    '.ssffwwffss.'
  ],
  sit: [
    '..f........f..',
    '.fwf......fwf.',
    '.fwwwwwwwwwwf.',
    '.fwgkwwwwkgwf.',
    '.fwwwwppwwwwf.',
    '.sffwwwwwwffs.',
    '..ffwwwwwwff..',
    '.fffwwwwwwfff.',
    '.ffffwwwwffffw',
    'sffwwffffwwfww',
    '.ssww.ss.wwsw.'
  ],
  sleep: [
    '....fwwwwwww....',
    '.f.fwwwwwwwwww..',
    'fwwwwwfffffffff.',
    'fnnwwfffffffffff',
    'pwwwffffffffwwwf',
    '.sssssssssssss..'
  ]
}
// The eyes of the sitting cat: shut, and shut and pleased.
const catShut = '.fwnnwwwwnnwf.', catGlad = '.fwkkwwwwkkwf.', catBlush = '.fpwwwppwwwpf.'

const dogArt = {
  side: [
    '..kk................',
    '.kkkk..............w',
    '.kkekk............kk',
    'wwkkkk...........kk.',
    'nwwkkkwwkkkkkkkkkkk.',
    '.wwkkwwwkkkkkkkkkkk.',
    '...kwwwwkkkkkkkkkkk.',
    '....wwwkkkkkkkkkkkk.',
    '....wwkkkkkkkkkkkkk.',
    '....kkkkkkkkkkkkkk..',
    '....sskkkkkkkkkkss..'
  ],
  front: [
    '.kk......kk.',
    'kkkk....kkkk',
    'kkkkkwwkkkkk',
    '.kekkwwkkek.',
    '.kkkwwwwkkk.',
    '..kwwnnwwk..',
    '..kkwwwwkk..',
    '.kkwwwwwwkk.',
    '.kkwwwwwwkkk',
    '.kkkwwwwkkkw',
    '.kkkkwwkkkk.'
  ],
  back: [
    '.kk......kk.',
    'kkkk....kkkk',
    'kkkkkkkkkkkk',
    '.kkkkkkkkkk.',
    '.kkkkkkkkkk.',
    '..kwwwwwwk..',
    '.kkkkkkkkkk.',
    '.kkkkkwkkkk.',
    '.kkkkkwkkkk.',
    '.kkkkkkkkkk.',
    '.kkkkkkkkkk.'
  ],
  sit: [
    '..kk......kk..',
    '.kkkk....kkkk.',
    '.kkkkkwwkkkkk.',
    '..kekkwwkkek..',
    '..kkkwwwwkkk..',
    '...kwwnnwwk...',
    '...kkwwwwkk...',
    '..kkwwwwwwkk..',
    '.kkkwwwwwwkkk.',
    '.kkkwwwwwwkkk.',
    '.kkkkwwwwkkkk.',
    '.kkkkwwwwkkkk.',
    '.kkwwkkkkwwkk.',
    '.kwwwkkkkwwwk.'
  ],
  sleep: [
    '..kk................',
    '.kkkkk..kkkkkkkk....',
    'kkekkkkkkkkkkkkkkk..',
    'wwkkkwwkkkkkkkkkkkk.',
    'nwwkwwwkkkkkkkkkkkkk',
    'wwwwwwkkkkkkkkkkkkkw',
    '.wwww.sskkkkkkkkssww'
  ]
}

const codePets = {
  khione(c, x, y, pose, frame, dir) {
    if (pose === 'walk' && (dir === 'left' || dir === 'right')) {
      pixels(c, catArt.side, catInks, x + 4, y + 9, dir === 'right')
      legs(c, fur, paper, x + 4, y + 17, 2, dir === 'right' ? 11 : 4, dir === 'right' ? 4 : 11, frame)
    } else if (pose === 'walk') {
      pixels(c, dir === 'up' ? catArt.back : catArt.front, catInks, x + 6, y + 9)
      paws(c, fur, paper, x + 8, y + 17, 2, 6, frame)
    } else if (pose === 'sleep') {
      // Breathing: her back a pixel higher on every other frame.
      const deep = frame % 2
      if (deep) pixels(c, catArt.sleep.slice(0, 1), catInks, x + 4, y + 12)
      pixels(c, catArt.sleep, catInks, x + 4, y + 13)
    } else {
      pixels(c, catArt.sit, catInks, x + 5, y + 8)
      const p = brush(c, x + 5, y + 8)
      if (frame === 1) pixels(c, [catShut], catInks, x + 5, y + 11)
      if (frame === 2) {
        p(fur, 11, -1)                              // an ear flicks
        p(fur, 13, 7)                               // and the tail's tip
      }
      if (frame === 3) pixels(c, [catGlad, catBlush], catInks, x + 5, y + 11)
    }
  },
  oreo(c, x, y, pose, frame, dir) {
    if (pose === 'walk' && (dir === 'left' || dir === 'right')) {
      pixels(c, dogArt.side, dogInks, x + 2, y + 5, dir === 'right')
      legs(c, coat, paper, x + 2, y + 16, 3, dir === 'right' ? 13 : 6, dir === 'right' ? 4 : 15, frame)
    } else if (pose === 'walk') {
      pixels(c, dir === 'up' ? dogArt.back : dogArt.front, dogInks, x + 6, y + 5)
      paws(c, coat, paper, x + 8, y + 16, 3, 6, frame)
    } else if (pose === 'sleep') {
      pixels(c, dogArt.sleep, dogInks, x + 2, y + 12)
      if (frame % 2) brush(c, x + 2, y + 12)(coat, 9, 0, 6, 1)
    } else {
      pixels(c, dogArt.sit, dogInks, x + 5, y + 5)
      const p = brush(c, x + 5, y + 5)
      // The tail, down or (frames 2 and 3) up; the tongue out in frame 3.
      const up = frame >= 2 ? 2 : 0
      p(coat, 13, 11 - up, 2, 2)
      p(paper, 15, 10 - up, 1, 2)
      if (frame === 1) for (const a of [3, 10]) p(coat, a, 3)
      if (frame === 3) {
        p('#f087a3', 6, 6, 2, 2)
        p(ink, 5, 6)
        p(ink, 8, 6)
      }
    }
  }
}

// A pet's frame with its cell's top left at `x`, `y`: the sheet's, else the drawing's.
function drawPet(who, pose, frame, direction, x, y, target = ctx) {
  const id = petIds[who]
  const sprite = CrewAssets.lookup(assets, images, 'pet', id, pose, frame, direction)
  if (sprite) {
    const [sx, sy, sw, sh] = sprite.rect
    target.imageSmoothingEnabled = false
    target.drawImage(sprite.image, sx, sy, sw, sh, x, y, sw / assets.scale, sh / assets.scale)
  } else codePets[id](target, x, y, pose, frame, direction)
}

// Khione's bed while she is out: the `cat_bed` tile; else, beside the art's `cat`, a bed in
// that tile's own shape and colours; else the code-drawn cat's bed without the cat.
const bedArt = [
  '......ggggggggggg......',
  '...ggiiiiiiiiiiiiigg...',
  '.giiihhhhhhhhhhhhhiiig.',
  'giihhhhhhhhhhhhhhhhhiig',
  'giihhhhjjjjjjjjjhhhhiig',
  '.iiihhhhhhhhhhhhhhhiiig',
  '.giiiiihhhhhhhhhiiiiig.',
  '...ghhhhhhhhhhhhhhhg...',
  '......gghhhhhhhggg.....'
]
const bedInks = { g: '#283325', i: '#5a8873', h: '#3a584e', j: '#283325' }
function emptyBed(x, y) {
  if (tile('cat_bed', x - 2, y - 3)) return
  if (tileSize('cat')) return pixels(ctx, bedArt, bedInks, x - 2, y + 2)
  const p = brush(ctx, x - 2, y - 3)
  p(dark, 2, 5, 19, 9)
  p(dark, 0, 7, 23, 5)
  p(leaf, 1, 7, 21, 5)
  p(leaf, 3, 6, 17, 7)
  p('#85a778', 3, 12, 17)
  // The cushion, with the hollow she left in it.
  p('#85a778', 4, 7, 15, 3)
  p('#a9c690', 5, 7, 13, 1)
  p('#5f8f66', 7, 8, 9, 2)
  p(leaf, 9, 9, 5, 1)
}

// The pet whose box, grown by `reach` logical pixels each way, holds the point.
function petAt(x, y, reach) {
  for (const hit of petHits) {
    const dx = Math.max(reach - hit.w / 2, 0), dy = Math.max(reach - hit.h / 2, 0)
    if (x >= hit.x - dx && x < hit.x + hit.w + dx && y >= hit.y - dy && y < hit.y + hit.h + dy) return hit
  }
  return null
}
// What is at a point of the room, in its own 400 by 272 whatever size the page shows it at
// (`width`, in CSS pixels): a pet, then a person, a desk or the board as ever, and where there
// is none of those, a pet within a fingertip (44 CSS pixels across, which on a phone is a good
// deal wider than a cat).
function hitTest(x, y, width) {
  const pet = petAt(x, y, 0)
  if (pet) return pet
  for (let i = hits.length - 1; i >= 0; i--) {
    const hit = hits[i]
    if (x >= hit.x && x < hit.x + hit.w && y >= hit.y && y < hit.y + hit.h) return hit
  }
  return petAt(x, y, 22 * W / width)
}

// What each pet is up to, in words: the panel's two buttons say it (and are how the keyboard pets them).
const nameOf = key => roster.find(member => member.id === key)?.label ?? key
function petWords(who, pet) {
  if (who === 'cat') {
    const nap = pet.asleep ? 'asleep ' : ''
    switch (pet.doing) {
      case 'home': return 'in her bed'
      case 'walk': return 'out for a stroll'
      case 'back': return 'on her way back to bed'
      case 'desk': return nap + 'on ' + nameOf(pet.on) + "'s desk"
      case 'hotdesk': return nap + 'on the hot desk'
      case 'window': return 'under the window'
      default: return nap + 'on the rug'
    }
  }
  switch (pet.doing) {
    case 'home': return 'on the rug by the table'
    case 'kasey': return 'out with ' + nameOf('kasey')
    case 'visitor': return 'greeting a visitor'
    case 'crew': return 'meeting ' + nameOf(pet.with)
    default: return 'trotting home'
  }
}
function showPets() {
  for (const entry of petButtons) {
    const words = petWords(entry.who, scene.roam[entry.who])
    if (words === entry.words) continue
    entry.words = words
    entry.status.textContent = words
    entry.button.setAttribute('aria-label', 'Pet ' + petNames[entry.who] + ', ' + words)
  }
}

// Optional art, back to front: [{ z, draw }]. Each piece appears only when its tile is there.
function decorThings() {
  const list = []
  for (const [name, { x, y }] of Object.entries(layout.optional)) {
    const size = assets?.tiles.frames[name] && tileSize(name)
    if (!size) continue
    // Oreo's place is bare while he is out and about.
    if (name === 'dog' && scene && !scene.roam.dog.home) continue
    list.push({ z: y + size[1], draw: () => {
      // The dog wags its tail a pixel and lifts its head (whimsy); petted in a still room, the head alone.
      const pet = name === 'dog' && scene?.pets.dog
      if (pet) {
        const up = pet.up || scene.roam.dog.happy
        tilePose(name, x, y, { move: pet.wag && layout.optional.dog.tail.concat(0, -1), tall: up && layout.optional.dog.seam })
        // Panting while he is petted: his tongue out, further on every other beat of the wag.
        if (scene.roam.dog.happy) brush(ctx, x, y)('#e26071', ...layout.optional.dog.tongue, 1, pet.wag ? 2 : 1)
      } else tile(name, x, y)
      if (name === 'bonsai' || name === 'tea_set') {
        // Adjacent stands form one table when both items are present.
        const top = y + size[1]
        r(ink, x, top, 16, 3)
        r(honey, x, top, 16, 1)
        for (const dx of [1, 13]) r(wood, x + dx, top + 3, 2, 7)
      }
    } })
  }
  return list
}
function optionalDecor() {
  for (const thing of decorThings()) thing.draw()
}

function render() {
  const h = hour()
  const night = h >= 19 || h < 7
  const twilight = h === 7 || h === 18
  const still = motion.matches
  const chosen = panel?.selected
  const table = layout.table
  room(night, twilight)

  const board = boardPlace()
  hits = [{ x: board.x, y: board.y, w: board.w, h: board.h, key: 'board' }]
  petHits = []
  const things = decorThings()   // furniture, decor and people, drawn back to front
  const names = []               // [text, x, y, key]
  const overlay = []             // bubbles, badges and marks, drawn over the evening light
  for (const [x, y] of layout.plants) things.push({ z: y, draw: () => plant(x, y) })
  for (const [x, y] of layout.lamps) things.push({ z: y, draw: () => lamp(x, y, false, night || twilight) })
  // Khione in her bed, or the bed alone and her wherever she has got to. Oreo likewise: on the
  // rug he is the `dog` tile (drawn with the decor), or his sheet where there is no such tile.
  const { cat: khione, dog: oreo } = scene.roam
  hover = null
  const roamer = (who, pet, place) => {
    if (!place) things.push({ z: pet.z, draw: () => drawPet(who, pet.pose, pet.frame, pet.dir, pet.ax - 12, pet.ay - 19) })
    const [x, y, w, h] = place || [pet.ax - 12, pet.ay - 19, 24, 20]
    petHits.push({ x, y, w, h, pet: who })
    if (!hover && pointer && pointer[0] >= x && pointer[0] < x + w && pointer[1] >= y && pointer[1] < y + h) hover = who
    // A name tag while the mouse is on it or it is being petted: under its feet, as a
    // visitor's is, which leaves the air above it to the hearts and the z's.
    if (hover === who || pet.happy) names.push([petNames[who], place ? x + w / 2 : pet.ax, place ? y + h + 3 : pet.ay + 4, 'pet'])
  }
  things.push({ z: layout.cat.y + 11, draw: () => khione.home
    ? drawSprite('cat', 'cat', 'idle', Number(catBlink(scene.t, still, calm) || khione.blink), 'left', layout.cat.x, layout.cat.y)
    : emptyBed(layout.cat.x, layout.cat.y) })
  roamer('cat', khione, khione.home && [layout.cat.x - 2, layout.cat.y - 3, 23, 14])
  const rugDog = layout.optional.dog
  roamer('dog', oreo, oreo.home && tileSize('dog') && [rugDog.x, rugDog.y, 24, 18])

  // The far half of the table goes behind Kasey; the near rim and the closed flap in front of him.
  things.push({ z: table.y + 26, draw: () =>
    tileRows('meeting_table', table.x, table.y, 0, table.split) || meetingTable(0, table.split) })
  things.push({ z: table.y + 61, draw: () =>
    tileRows('meeting_table', table.x, table.y, table.split, table.h) || meetingTable(table.split, table.h) })
  if (!scene.gateOpen) things.push({ z: table.y + 62, draw: () => gateFlap(false) })
  else if (!tileSize('meeting_table')) things.push({ z: table.y + 26, draw: () => gateFlap(true) })

  // `left`, `top` is the floor tile's corner under the feet. `carrying` adds a paper in hand.
  const person = (id, actor, left, top, carrying) => {
    // A gag or the work at a desk may turn the character, hold its frame or move it a pixel.
    const tweak = actor.tweak
    const pose = tweak?.pose ?? actor.pose, frame = tweak?.frame ?? actor.frame, dir = tweak?.dir ?? actor.dir
    const { x, y, z } = characterPosition(Math.round(left), Math.round(top), pose)
    things.push({ z, draw: () => {
      if (tweak) tweaked(id, pose, frame, dir, x, y, tweak)
      else drawSprite('character', id, pose, frame, dir, x, y)
      if (carrying && dir !== 'up') drawSprite('paper', id, 'idle', 0, 'down', x + (dir === 'left' ? 1 : 10), y + 12)
    } })
    hits.push({ x, y, w: 16, h: 24, key: id })
    return { x, y, z }
  }
  for (const { x, y, z } of chairPositions(scene, assets?.scale)) {
    things.push({ z, draw: () => chair(x, y) })
  }
  for (const [id, station] of Object.entries(layout.stations)) {
    const x = station.desk[0] * TILE + 8, y = station.desk[1] * TILE + 8
    hits.push({ x: x - 30, y: y - 8, w: 60, h: 24, key: id })
    things.push({ z: y + 16, draw: () => {
      drawSprite('desk', id, 'idle', 0, 'down', x, y)
      if (scene.actors[id]?.paper) drawSprite('paper', id, 'idle', 0, 'down', x - 14, y - 7)
    } })
  }
  roster.forEach((member, i) => {
    if (member.id === 'kasey') return
    const [c, row] = layout.stations[member.id].seat
    const side = table.sides[member.id]
    // Before the first snapshot names them, everyone is at the table.
    const a = scene.actors[member.id] ?? {
      x: side.tile[0] * TILE + side.nudge[0], y: side.tile[1] * TILE + side.nudge[1], dir: side.dir, where: 'table',
      pose: side.dir === 'down' ? 'idle' : 'walk',
      frame: side.dir !== 'down' ? standFrame(assets, member.id, side.dir)
        : still ? 0 : frameAt(assets, member.id, 'idle', 'down', scene.t + i * 370)
    }
    const { x, y, z } = person(member.id, a, a.x, a.y, a.carrying)
    // The name plate belongs to the desk. Away from it only the selected one carries a name.
    const atDesk = a.where === 'desk'
    names.push([atDesk && a.label || member.label, c * TILE + 8, row * TILE + 13, member.id])
    const tagged = !atDesk && member.id === chosen
    if (tagged) names.push([member.label, x + 8, y - 9, member.id])
    if (a.helper) {
      const beside = c < layout.cols / 2 ? x - 9 : x + 17
      things.push({ z: z + 1, draw: () => drawSprite('helper', member.id, 'sit', a.helperFrame, 'down', beside, y + 12) })
    }
    if (a.puff != null) overlay.push(() => drawSprite('puff', member.id, 'idle', Math.floor(a.puff * 4), 'down', x + 2, y - 8))
    if (a.bubble) overlay.push(() => bubble(a.bubble, x + 8, y - 3, a.thought))
    if (a.badge) overlay.push(() => {
      r(ink, x + 11, y, textWidth(a.badge) + 4, 9)
      r(gold, x + 12, y + 1, textWidth(a.badge) + 2, 7)
      write(a.badge, x + 13, y + 2, ink)
    })
    if (a.alert) overlay.push(() => drawSprite('alert', member.id, 'idle', 0, 'down', x + 5, y - (a.bubble || tagged ? 23 : 12) + scene.bob))
  })

  const kasey = scene.kasey
  const { x: kx, y: ky } = person('kasey', kasey, kasey.x + kasey.lean[0], kasey.y + kasey.lean[1])
  // His name plate is on the gate's flap: it is out of sight with the flap while he is away.
  const title = roster.find(member => member.id === 'kasey')?.label ?? 'Kasey'
  if (!scene.gateOpen) names.push([title, table.gate.x + table.gate.w / 2, table.gate.y + 18, 'kasey'])
  if (kasey.bubble) overlay.push(() => projects(kasey.bubble, kx + 19, ky - 13))
  if (kasey.alert) overlay.push(() => drawSprite('alert', 'kasey', 'idle', 0, 'down', kx + 5, ky - 12 + scene.bob))

  let spoken = false, seated = false
  const [hc, hr] = layout.stations.visitor.seat
  for (const visitor of scene.visitors) {
    const { x, y, z } = person('visitor', visitor, visitor.x, visitor.y)
    names.push([truncate(visitor.label || 'Visitor', 7), x + 8, z + 2, 'visitor'])
    seated = seated || (visitor.slot === 0 && visitor.mode === 'stay')
    if (visitor.puff != null) overlay.push(() => drawSprite('puff', 'visitor', 'idle', Math.floor(visitor.puff * 4), 'down', x + 2, y - 8))
    // Standing visitors are close together, so only the first one gets its bubble drawn.
    const speaks = visitor.bubble && visitor.mode === 'stay' && !spoken
    if (speaks) {
      spoken = true
      overlay.push(() => bubble(visitor.bubble, x + 8, y - 3, visitor.thought))
    }
    if (visitor.alert) overlay.push(() => drawSprite('alert', 'visitor', 'idle', 0, 'down', x + 5, y - (speaks ? 23 : 12) + scene.bob))
  }
  if (!seated) names.unshift(['Hot Desk', hc * TILE + 8, hr * TILE + 13, 'visitor'])
  if (scene.extraVisitors) names.push(['+' + scene.extraVisitors, hc * TILE + 8, hr * TILE + 23, 'visitor'])

  things.sort((a, b) => a.z - b.z)
  for (const thing of things) thing.draw()
  // Under the name plates, and under the bubbles and badges drawn last: nothing whimsical
  // ever covers a word.
  particles()
  for (const [text, x, y, key] of names) label(text, x, y, key === chosen)
  if (night || twilight) {
    r(night ? '#1e205c55' : '#ff70352b', 0, 0, W, H)
    for (const [x, y] of layout.lamps) lamp(x, y, true)
  }
  for (const flying of scene.papers) {
    drawSprite('paper', 'kasey', 'idle', 0, 'down', Math.round(flying.x), Math.round(flying.y))
  }
  for (const draw of overlay) draw()
  showPets()
}

// Forward only the sounds emitted by this animation step.
function play(sounds) {
  for (const sound of sounds) {
    try {
      window.CrewCottageAudio?.play(sound.name, sound)
    } catch (error) {
      console.warn('Audio hook:', error)
    }
  }
}

// Advances the scene by the real time since the last tick, in steps of at most 100 ms.
function tick() {
  const now = performance.now()
  let left = Math.min(Math.max(now - last, 0), 2000)
  last = now
  let effects = queued
  queued = []
  do {
    const dt = Math.min(left, 100)
    scene = advance(scene, snapshot, effects, dt, motion.matches, assets, calm)
    play(scene.sounds)
    effects = []
    left -= dt
  } while (left > 0)
  render()
}

// The hub's clock, for "how long has this been waiting": this device's own, moved by however
// far the two were apart when the newest snapshot came in.
let ahead = 0
const hubNow = () => Date.now() + ahead

// `first`: the first snapshot of a connection, after the page loaded, slept or lost the stream.
// It is caught up with and nothing in it is played (see `effectsCursor`).
function receive(value, first) {
  snapshot = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  if (Number.isFinite(snapshot.now)) ahead = snapshot.now - Date.now()
  const step = effectsCursor(cursor, snapshot, undefined, first)
  if (cursor && cursor.epoch !== step.cursor.epoch) {
    scene = null
    queued = []
  }
  cursor = step.cursor
  queued.push(...step.play)
  panel?.update(snapshot, step.play)
  tick()
}

const connection = document.querySelector('#connection')
function online(text, on) {
  if (connection.textContent !== text) connection.textContent = text
  connection.classList.toggle('online', on)
}

let demoHistory = {}
function playDemo() {
  const demo = globalThis.CrewDemo.build(Date.now())
  for (const frame of demo.frames) {
    setTimeout(() => {
      demoHistory = frame.history
      receive(frame.snapshot)
      // What the script asks of the room itself (Khione's stroll) rides along with the frame:
      // effects no server sends, played like the snapshot's own.
      if (Array.isArray(frame.cues) && frame.cues.length) {
        queued.push(...frame.cues)
        tick()
      }
    }, frame.at)
  }
  setTimeout(playDemo, demo.duration)
}

// `key` is always one of the roster ids below, never a string from a snapshot.
async function loadHistory(key) {
  if (!people.some(member => member.id === key)) return []
  if (demoMode) return Object.hasOwn(demoHistory, key) ? demoHistory[key] : []
  const response = await fetch('/api/history?actor=' + encodeURIComponent(key))
  if (!response.ok) throw new Error('History request failed: ' + response.status)
  const body = await response.json()
  return Array.isArray(body?.entries) ? body.entries : []
}

function hitAt(event) {
  return hitTest(event.offsetX * W / canvas.clientWidth, event.offsetY * H / canvas.clientHeight, canvas.clientWidth)
}

// Petting: a click or a tap on a pet, or its button in the panel. The model does the rest
// (`{ t: 'pet' }` in anim.js): hearts and a slow blink, or a hard wag and panting, for PET_MS.
function stroke(who) {
  tick()                              // bring the scene up to now, so the petting starts now
  queued.push({ t: 'pet', who })
  tick()
  // With reduced motion nothing redraws by itself: come back when the moment is over.
  if (motion.matches) setTimeout(tick, PET_MS + 300)
}
canvas.addEventListener('click', event => {
  const hit = hitAt(event)
  if (hit?.pet) stroke(hit.pet)
  else if (hit?.key === 'board') panel.showBoard()
  else if (hit) panel.select(hit.key)
})
canvas.addEventListener('mousemove', event => {
  canvas.style.cursor = hitAt(event) ? 'pointer' : ''
})
// The pet under the mouse shows its name. A finger does not hover: a tap pets, and the name
// shows while it does.
function point(event) {
  pointer = event?.pointerType === 'mouse'
    ? [event.offsetX * W / canvas.clientWidth, event.offsetY * H / canvas.clientHeight] : null
  const under = pointer ? petAt(pointer[0], pointer[1], 0)?.pet ?? null : null
  if (under !== hover && scene) render()
}
canvas.addEventListener('pointermove', point)
canvas.addEventListener('pointerleave', () => point(null))

// The panel's two buttons do the same for the keyboard, and say where each pet has got to.
for (const who of ['cat', 'dog']) {
  const button = document.querySelector('#pet-' + who)
  if (!button) continue
  const icon = button.querySelector('canvas'), status = button.querySelector('small')
  const c = icon.getContext('2d')
  c.scale(2, 2)
  petButtons.push({ who, button, status, c, words: '' })
  button.addEventListener('click', () => stroke(who))
}
function drawPetIcons() {
  for (const { who, c } of petButtons) {
    c.clearRect(0, 0, 24, 20)
    drawPet(who, 'sit', 0, 'down', 0, 0, c)
  }
}

try {
  const response = await fetch('/api/roster')
  const list = response.ok ? await response.json() : []
  roster = (Array.isArray(list) ? list : []).filter(member =>
    member && typeof member.id === 'string' && typeof member.label === 'string' &&
    (member.id === 'kasey' || isCrew(member.id)))
} catch (error) {
  console.warn('Roster:', error)
}
if (!roster.some(member => member.id === 'kasey')) roster = fallbackRoster
// The roster owns the desks; visitors share the hot desk and one history.
const people = roster.concat({ id: 'visitor', label: 'Visitors', model: null, prop: 'Hot desk' })

// Brings the selected entry's details into view, under the strip when it is stuck to the top.
const strip = document.querySelector('#needs'), detail = document.querySelector('#detail')
function reveal() {
  const stuck = getComputedStyle(strip).position === 'sticky' ? strip.offsetHeight : 0
  document.documentElement.style.setProperty('--needs-height', stuck + 'px')
  detail.scrollIntoView({ block: 'start', behavior: motion.matches ? 'auto' : 'smooth' })
  document.querySelector('#name').focus({ preventScroll: true })
}

panel = createPanel({
  people,
  loadHistory,
  drawIcon,
  onSelect: () => { if (scene) render() },
  clock: hubNow,
  // Whoever handed a run on and is waiting for it: the scene remembers, the snapshot does not say.
  waiting: () => scene ? Object.values(scene.parents) : [],
  narrow: () => !besidePanel.matches,
  reveal
})

drawPetIcons()
tick()
if (demoMode) {
  online('Demo', true)
  playDemo()
} else {
  // The stream, and coming back to it. A phone suspends the page and may leave the stream
  // looking open with nothing arriving; `createStream` (companion.js) opens a new one when the
  // page is seen again, and says so honestly while it does.
  const words = { connected: 'Connected', reconnecting: 'Reconnecting' }
  const stream = globalThis.CrewCompanion.createStream({
    open: () => new EventSource('/events'),
    probe: () => fetch('/api/state', { cache: 'no-store' }).then(response => response.status),
    timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id) },
    onState: state => online(words[state], state === 'connected'),
    onSnapshot(value, first) {
      try {
        receive(value, first)
      } catch (error) {
        console.warn('Snapshot:', error)
      }
    },
    // The pairing ran out or was withdrawn (`hub unpair`): the pairing page, not a dead office.
    onUnpaired: () => location.replace('/pair')
  })
  stream.start()
  let hiddenAt = document.hidden ? Date.now() : null
  function seen(persisted) {
    const hiddenMs = hiddenAt === null ? 0 : Date.now() - hiddenAt
    hiddenAt = null
    last = performance.now()          // the room does not run to catch up with the time away
    stream.wake({ hiddenMs, persisted })
    tick()
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now()
    else seen(false)
  })
  addEventListener('pagehide', () => { hiddenAt ??= Date.now() })
  addEventListener('pageshow', event => { if (!document.hidden) seen(event.persisted) })
  addEventListener('online', () => { if (!document.hidden) stream.wake() })
}
// With reduced motion nothing moves, so the scene is drawn only when something changes.
motion.addEventListener('change', tick)
setInterval(() => { if (!motion.matches) tick() }, 50)
setInterval(tick, 60000)
// The waits in the strip and the list count up by themselves.
setInterval(() => panel.tick(), 1000)
