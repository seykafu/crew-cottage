import { createPanel } from './panel.js'

// The animation model and the demo script are classic scripts loaded before this module.
const { layout, characterPosition, chairPositions, frameAt, advance, effectsCursor, truncate, TILE } = globalThis.CrewAnim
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
    if (scene) render()
  })
}

function resize() {
  const space = innerWidth - (innerWidth >= 960 ? 372 : 24)
  const scale = Math.max(1, Math.floor(space / 320))
  canvas.style.width = 320 * scale + 'px'
  canvas.style.height = 208 * scale + 'px'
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

function room(night, twilight) {
  if (!tile('wall', 0, 0)) {
    r('#f8dfad', 0, 0, 320, 48)
    for (let x = 0; x < 320; x += 8) r('#efd29f', x, 0, 1, 43)
    r(wood, 0, 0, 320, 4)
    r(honey, 0, 3, 320, 1)
    r(wood, 0, 42, 320, 6)
    r(honey, 0, 43, 320, 2)
  }
  if (!tile('floor', 0, 48)) {
    r('#ac603e', 0, 48, 320, 160)
    for (let y = 49; y < 208; y += 8) {
      for (let x = -((y * 3) % 40); x < 320; x += 40) {
        r(['#da8955','#e29a62','#e09259'][(x + y + 100) % 3], x, y, 39, 7)
        r('#efa86b', x, y, 39, 1)
        r('#cb794e', x + 4, y + 4, 7 + (x + 50) % 12, 1)
        r('#edaa71', x + 26, y + 2, 9, 1)
      }
    }
  }
  windowPane(16, night, twilight)
  windowPane(218, night, twilight)
  // Chalkboard and pinboard
  if (!tile('chalkboard', 69, 7)) {
    r(wood, 69, 7, 53, 32)
    r(dark, 71, 9, 49, 28)
  }
  chalkboard()
  r(paper, 107, 36, 5, 1)
  if (!tile('corkboard', 130, 6)) {
    r(wood, 130, 6, 76, 33)
    r('#c67b47', 132, 8, 72, 29)
    for (let i = 0; i < 5; i++) {
      const x = 136 + i * 13, y = 11 + i * 5 % 10
      r(i % 2 ? '#ffda73' : paper, x, y, 10, 13)
      r('#bb4735', x + 4, y, 2, 2)
      r('#cc9f75', x + 2, y + 5, 6, 1)
      r('#cc9f75', x + 2, y + 8, 4, 1)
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
  if (tile('rug', 85, 99)) return
  // Woven rug
  for (let y = 101; y < 154; y += 3) r(paper, 85, y, 134, 1)
  r('#993f39', 89, 99, 126, 57)
  r('#ffba78', 92, 102, 120, 51)
  r('#c55c45', 94, 104, 116, 47)
  for (let i = 0; i < 9; i++) {
    for (const y of [109, 146]) {
      r(light, 102 + i * 12, y - 2, 2, 5)
      r(light, 100 + i * 12, y, 6, 1)
    }
  }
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

function cat(x, y, blink) {
  if (tile('cat', x - 2, y - 3)) return
  const p = brush(ctx, x, y)
  p(wood, -2, 8, 23, 3)
  p(ink, 2, 0, 16, 10)
  p(honey, 3, 1, 14, 8)
  p(ink, -1, -3, 3, 10)
  p(ink, 7, -3, 3, 10)
  p(light, 0, -1, 9, 9)
  p(paper, 3, 4, 4, 4)
  for (const x of [1, 6]) p(ink, x, 3, 2, blink ? 2 : 1)
  p(ink, 4, 5)
  p(light, 10, 7, 10, 3)
  p(paper, 10, 7, 3, 3)
  p(wood, 14, 1, 2, 4)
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

function desk(id, x, y, lit) {
  const wide = id === 'kasey'
  const w = wide ? 42 : 28
  const p = brush(ctx, x, y)
  if (!tile(wide ? 'table' : 'desk', x - w - 2, y - 8)) {
    p('#63303955', -w - 2, 4, 2 * w + 4, 12)
    for (const a of [-w + 2, w - 7]) {
      p(ink, a, 4, 5, 11)
      p(wood, a + 1, 6, 3, 7)
    }
    p(ink, -w, -8, 2 * w, 16)
    p(wood, 1 - w, -7, 2 * w - 2, 14)
    p(wide ? '#e7ae70' : '#c77d4c', 1 - w, -7, 2 * w - 2, 10)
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
    case 'kasey':
      p('#ffedd0', 12, -6, 19, 8)
      p('#c3946e', 21, -6, 1, 8)
      for (const b of [-4, -2, 0]) p(wood, 14, b, 5, 1)
      lamp(x - 31, y, false, lit)
      break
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
  const pants = id === 'kasey' ? leaf : dark
  for (const side of [-1, 1]) {
    const a = side < 0 ? 4 : 9
    const foot = (sit ? 19 : 22) - bob - (step === side ? 2 : 0)
    p(pants, a, 17, 3, foot - 16)
    p(ink, a + turn, foot, 3, 2)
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
    character('kasey', c, x, y, pose, frame, direction, '#47292a', paper, peach, (p, back) => {
      for (const a of [1, 13]) p('#47292a', a, 6, 2, 10)
      p('#eab04f', 3, 1, 10, 4)
      p(light, 4, 0, 8, 2)
      p('#c73c35', 3, 3, 10, 2)
      p('#ffda77', 0, 5, 16, 2)
      p(leaf, 4, 15, 8, 5)
      for (const a of [5, 10]) {
        p(leaf, a, 13, 1, 3)
        p(gold, a, 15)
      }
      if (!back) {
        p(wood, 9, 14, 6, 7)
        p(paper, 10, 15, 4, 5)
        p(dark, 11, 14, 2, 2)
      }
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
const textWidth = text => Math.max(0, letters(text).length * 4 - 1)
function write(text, x, y, color) {
  letters(text).forEach((letter, i) => {
    const rows = glyphs.get(letter) ?? glyphs.get('?')
    for (let j = 0; j < 5; j++) {
      for (let k = 0; k < 3; k++) {
        if (rows[j] & (4 >> k)) r(color, x + i * 4 + k, y + j)
      }
    }
  })
}
function label(text, x, y, chosen) {
  const left = Math.max(2, Math.min(317 - textWidth(text), x - letters(text).length * 2))
  r('#432932ed', left - 2, y - 2, textWidth(text) + 4, 9)
  write(text, left, y, chosen ? gold : paper)
}

// One line of speech over a head. `cx` is the speaker's middle, `bottom` the tail's root.
function bubble(line, cx, bottom) {
  const edge = line.dim ? '#7d7377' : ink, fill = line.dim ? '#b9b3a8' : paper
  const w = textWidth(line.text) + 6
  const x = Math.max(1, Math.min(319 - w, Math.round(cx - w / 2)))
  const y = bottom - 9
  r(edge, x + 1, y, w - 2, 9)
  r(edge, x, y + 1, w, 7)
  r(fill, x + 1, y + 1, w - 2, 7)
  r(edge, cx - 1, bottom, 3, 1)
  r(edge, cx, bottom + 1, 1, 1)
  r(fill, cx - 1, bottom - 1, 3, 1)
  write(line.text, x + 3, y + 2, line.dim ? '#6a5f63' : ink)
}

// Kasey's list of projects, to the right of her head.
const dots = { busy: '#4f9d5d', idle: '#b9a98f', alert: '#e8473a' }
function projects(list, x, y) {
  const rows = list.lines.map(line => line.text).concat(list.more ? ['+' + list.more] : [])
  const w = Math.max(...rows.map(textWidth)) + 11
  const h = rows.length * 7 + 3
  const left = Math.min(x, 319 - w)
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

// Today's counts in chalk: one letter per desk, X for Codex and V for visitors.
const chalk = [
  ['builder', 'B', '#8fbdf0'], ['writer', 'W', '#f09aae'], ['researcher', 'R', '#f4c95d'],
  ['deep-researcher', 'D', '#79d6cd'], ['artist', 'A', '#f7b3c5'], ['composer', 'C', '#cfd078'],
  ['codex', 'X', '#b5d8de'], ['visitor', 'V', '#d4d4d4']
]
const whole = (value, most) => Number.isFinite(value) ? Math.max(0, Math.min(most, Math.floor(value))) : 0
function chalkboard() {
  const board = snapshot.board && typeof snapshot.board === 'object' ? snapshot.board : {}
  const counts = new Map()
  for (const row of Array.isArray(board.rows) ? board.rows : []) {
    if (row && typeof row.actor === 'string') counts.set(row.actor, whole(row.count, 99))
  }
  const total = String(whole(board.total, 999))
  write('Today', 73, 11, paper)
  write(total, 118 - textWidth(total), 11, gold)
  r('#fff1cb40', 73, 17, 45, 1)
  chalk.forEach(([key, letter, color], i) => {
    const x = 73 + i % 3 * 16, y = 19 + Math.floor(i / 3) * 6
    const count = counts.get(key) ?? 0
    write(letter, x, y, color)
    write(count ? String(count) : '-', x + 5, y, count ? paper : '#7f9a96')
  })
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
        const bottom = id === 'wall' ? 48 : 208
        for (let top = y; top < bottom; top += h) {
          for (let left = x; left < 320; left += w) {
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
  if (kind === 'cat') cat(x, y, frame)
  if (kind === 'desk') desk(id, x, y, pose === 'lit')
  if (kind === 'paper') sheet(x, y)
  if (kind === 'puff') puff(x, y, frame)
  if (kind === 'alert') alertMark(x, y)
}

function optionalDecor() {
  for (const [name, { x, y }] of Object.entries(layout.optional)) {
    if (!assets?.tiles.frames[name] || !tile(name, x, y)) continue
    if (name === 'bonsai' || name === 'tea_set') {
      // Adjacent stands form one table when both items are present.
      r(ink, x, 116, 16, 3)
      r(honey, x, 116, 16, 1)
      for (const dx of [1, 13]) r(wood, x + dx, 119, 2, 7)
    }
  }
}

function render() {
  const h = hour()
  const night = h >= 19 || h < 7
  const twilight = h === 7 || h === 18
  const still = motion.matches
  const chosen = panel?.selected
  room(night, twilight)
  optionalDecor()
  for (const [x, y] of [[9, 57], [202, 59], [306, 105], [24, 137], [232, 155]]) plant(x, y)
  const lamps = [[76, 121], [290, 144], [121, 120]]
  for (const [x, y] of lamps.slice(0, 2)) lamp(x, y, false, night || twilight)
  drawSprite('cat', 'cat', 'idle', Number(!still && scene.t % 6300 > 6100), 'left', 253, 126)

  hits = [{ x: 69, y: 7, w: 53, h: 32, key: 'board' }]
  const things = []        // desks and people, drawn back to front
  const names = []         // [text, x, y, key]
  const overlay = []       // bubbles, badges and marks, drawn over the evening light
  const person = (id, actor, left, top) => {
    const { pose, frame, dir } = actor
    const { x, y, z } = characterPosition(left, top, pose)
    things.push({ z, draw: () => drawSprite('character', id, pose, frame, dir, x, y) })
    hits.push({ x, y, w: 16, h: 24, key: id })
    return { x, y, z }
  }
  for (const { x, y, z } of chairPositions(scene, assets?.scale)) {
    things.push({ z, draw: () => chair(x, y) })
  }
  for (const [id, station] of Object.entries(layout.stations)) {
    const x = station.desk[0] * TILE + 8, y = station.desk[1] * TILE + 8
    things.push({ z: y + 16, draw: () => {
      drawSprite('desk', id, night || twilight ? 'lit' : 'idle', 0, 'down', x, y)
      if (scene.actors[id]?.paper) drawSprite('paper', id, 'idle', 0, 'down', x - 14, y - 7)
    } })
  }
  roster.forEach((member, i) => {
    if (member.id === 'kasey') return
    const [c, row] = layout.stations[member.id].seat
    const a = scene.actors[member.id] ??
      { pose: 'idle', frame: still ? 0 : frameAt(assets, member.id, 'idle', 'down', scene.t + i * 370), dir: 'down' }
    const { x, y, z } = person(member.id, a, c * TILE, row * TILE)
    names.push([a.label || member.label, x + 8, z + 2, member.id])
    if (a.helper) {
      const side = c < 10 ? x - 9 : x + 17
      things.push({ z: z + 1, draw: () => drawSprite('helper', member.id, 'sit', a.helperFrame, 'down', side, y + 12) })
    }
    if (a.puff != null) overlay.push(() => drawSprite('puff', member.id, 'idle', Math.floor(a.puff * 4), 'down', x + 2, y - 8))
    if (a.bubble) overlay.push(() => bubble(a.bubble, x + 8, y - 3))
    if (a.badge) overlay.push(() => {
      r(ink, x + 11, y, textWidth(a.badge) + 4, 9)
      r(gold, x + 12, y + 1, textWidth(a.badge) + 2, 7)
      write(a.badge, x + 13, y + 2, ink)
    })
    if (a.alert) overlay.push(() => drawSprite('alert', member.id, 'idle', 0, 'down', x + 5, y - (a.bubble ? 23 : 12) + scene.bob))
  })

  const kasey = scene.kasey
  const { x: kx, y: ky, z: kz } = person('kasey', kasey, Math.round(kasey.x), Math.round(kasey.y))
  // Her name stays at her seat, so it does not cover the desk she is visiting.
  if (!kasey.job) names.push([roster.find(member => member.id === 'kasey')?.label ?? 'Kasey', kx + 8, kz + 2, 'kasey'])
  if (kasey.bubble) overlay.push(() => projects(kasey.bubble, kx + 19, ky - 13))
  if (kasey.alert) overlay.push(() => drawSprite('alert', 'kasey', 'idle', 0, 'down', kx + 5, ky - 12 + scene.bob))

  let spoken = false, seated = false
  for (const visitor of scene.visitors) {
    const { x, y, z } = person('visitor', visitor, Math.round(visitor.x), Math.round(visitor.y))
    names.push([truncate(visitor.label || 'Visitor', 7), x + 8, z + 2, 'visitor'])
    seated = seated || visitor.slot === 0
    if (visitor.puff != null) overlay.push(() => drawSprite('puff', 'visitor', 'idle', Math.floor(visitor.puff * 4), 'down', x + 2, y - 8))
    // Standing visitors are close together, so only the first one gets its bubble drawn.
    const speaks = visitor.bubble && visitor.mode === 'stay' && !spoken
    if (speaks) {
      spoken = true
      overlay.push(() => bubble(visitor.bubble, x + 8, y - 3))
    }
    if (visitor.alert) overlay.push(() => drawSprite('alert', 'visitor', 'idle', 0, 'down', x + 5, y - (speaks ? 23 : 12) + scene.bob))
  }
  if (!seated) names.unshift(['Hot Desk', 264, 93, 'visitor'])
  if (scene.extraVisitors) names.push(['+' + scene.extraVisitors, 304, 109, 'visitor'])

  things.sort((a, b) => a.z - b.z)
  for (const thing of things) thing.draw()
  for (const [text, x, y, key] of names) label(text, x, y, key === chosen)
  if (night || twilight) {
    r(night ? '#1e205c55' : '#ff70352b', 0, 0, 320, 208)
    for (const [x, y] of lamps) lamp(x, y, true)
  }
  for (const flying of scene.papers) {
    drawSprite('paper', 'kasey', 'idle', 0, 'down', Math.round(flying.x), Math.round(flying.y))
  }
  for (const draw of overlay) draw()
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
    scene = advance(scene, snapshot, effects, dt, motion.matches, assets)
    play(scene.sounds)
    effects = []
    left -= dt
  } while (left > 0)
  render()
}

function receive(value) {
  snapshot = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const step = effectsCursor(cursor, snapshot)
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
  connection.textContent = text
  connection.classList.toggle('online', on)
}

let demoHistory = {}
function playDemo() {
  const demo = globalThis.CrewDemo.build(Date.now())
  for (const frame of demo.frames) {
    setTimeout(() => {
      demoHistory = frame.history
      receive(frame.snapshot)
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
  const x = event.offsetX * 320 / canvas.clientWidth, y = event.offsetY * 208 / canvas.clientHeight
  for (let i = hits.length - 1; i >= 0; i--) {
    const hit = hits[i]
    if (x >= hit.x && x < hit.x + hit.w && y >= hit.y && y < hit.y + hit.h) return hit
  }
  return null
}
canvas.addEventListener('click', event => {
  const hit = hitAt(event)
  if (hit?.key === 'board') panel.showBoard()
  else if (hit) panel.select(hit.key)
})
canvas.addEventListener('mousemove', event => {
  canvas.style.cursor = hitAt(event) ? 'pointer' : ''
})

try {
  const response = await fetch('/api/roster')
  const list = response.ok ? await response.json() : []
  roster = (Array.isArray(list) ? list : []).filter(member =>
    member && typeof member.id === 'string' && typeof member.label === 'string' &&
    Object.hasOwn(layout.stations, member.id) && member.id !== 'visitor')
} catch (error) {
  console.warn('Roster:', error)
}
if (!roster.some(member => member.id === 'kasey')) roster = fallbackRoster
// The roster owns the desks; visitors share the hot desk and one history.
const people = roster.concat({ id: 'visitor', label: 'Visitors', model: null, prop: 'Hot desk' })

panel = createPanel({
  people,
  loadHistory,
  drawIcon,
  onSelect: () => { if (scene) render() }
})

tick()
if (demoMode) {
  online('Demo', true)
  playDemo()
} else {
  const events = new EventSource('/events')
  events.onopen = () => online('Connected', true)
  events.onerror = () => online('Disconnected', false)
  events.addEventListener('state', event => {
    try {
      receive(JSON.parse(event.data))
    } catch (error) {
      console.warn('Snapshot:', error)
    }
  })
}
// With reduced motion nothing moves, so the scene is drawn only when something changes.
motion.addEventListener('change', tick)
setInterval(() => { if (!motion.matches) tick() }, 50)
setInterval(tick, 60000)
