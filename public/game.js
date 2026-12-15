// Tile coordinates [column, row]. Seats mark the tile under each character's feet.
export const layout = {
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
  }
}

const canvas = document.querySelector('main > canvas')
const ctx = canvas.getContext('2d')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
const clock = new Intl.DateTimeFormat('en-CA', {
  hour: '2-digit', hourCycle: 'h23', timeZone: 'America/Toronto'
})
const preview = new URLSearchParams(location.search).get('hour')
const hour = () => /^(?:[01]?\d|2[0-3])$/.test(preview) ? Number(preview) : Number(clock.format(new Date()))
let snapshot = null
let displayedCount = 0
let roster = []

function resize() {
  const space = innerWidth - (innerWidth >= 960 ? 320 : 24)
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

function windowPane(x, night, twilight) {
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
  r('#f8dfad', 0, 0, 320, 48)
  for (let x = 0; x < 320; x += 8) r('#efd29f', x, 0, 1, 43)
  r(wood, 0, 0, 320, 4)
  r(honey, 0, 3, 320, 1)
  r(wood, 0, 42, 320, 6)
  r(honey, 0, 43, 320, 2)
  r('#ac603e', 0, 48, 320, 160)
  for (let y = 49; y < 208; y += 8) {
    for (let x = -((y * 3) % 40); x < 320; x += 40) {
      r(['#da8955','#e29a62','#e09259'][(x + y + 100) % 3], x, y, 39, 7)
      r('#efa86b', x, y, 39, 1)
      r('#cb794e', x + 4, y + 4, 7 + (x + 50) % 12, 1)
      r('#edaa71', x + 26, y + 2, 9, 1)
    }
  }
  windowPane(16, night, twilight)
  windowPane(218, night, twilight)
  // Chalkboard and pinboard
  r(wood, 69, 7, 53, 32)
  r(dark, 71, 9, 49, 28)
  ctx.font = '8px monospace'
  ctx.fillStyle = paper
  ctx.fillText('Today', 83, 18)
  r(paper, 107, 36, 5, 1)
  r(wood, 130, 6, 76, 33)
  r('#c67b47', 132, 8, 72, 29)
  for (let i = 0; i < 5; i++) {
    const x = 136 + i * 13, y = 11 + i * 5 % 10
    r(i % 2 ? '#ffda73' : paper, x, y, 10, 13)
    r('#bb4735', x + 4, y, 2, 2)
    r('#cc9f75', x + 2, y + 5, 6, 1)
    r('#cc9f75', x + 2, y + 8, 4, 1)
  }
  const x = layout.door[0] * 16 - 6
  r(ink, x, 6, 28, 42)
  r(wood, x + 2, 8, 24, 40)
  r('#558372', x + 4, 10, 20, 37)
  for (const y of [13, 30]) {
    r(dark, x + 7, y, 14, 14)
    r('#719883', x + 8, y + 1, 13, 13)
  }
  r(gold, x + 20, 27, 3, 3)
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

function lamp(x, y, glow) {
  const p = brush(ctx, x, y)
  if (glow) {
    for (const a of [20, 15, 10]) {
      p('#ffcc5422', -a, -a - 13, 2 * a, 2 * a)
    }
    return
  }
  p(ink, -4, -2, 9, 2)
  p(wood, -1, -12, 3, 10)
  p(gold, -6, -14, 13, 5)
  p(light, -4, -18, 9, 5)
  p('#fff4aa', -5, -13, 11, 3)
}

function cat(x, y, blink) {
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

function desk(id, x, y) {
  const wide = id === 'kasey'
  const w = wide ? 42 : 28
  const p = brush(ctx, x, y)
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
  if (id === 'visitor') {
    p(ink, -8, 1, 16, 16)
    p(leaf, -7, 2, 14, 12)
    p('#85a778', -6, 3, 12, 2)
    p(paper, 12, -6, 10, 6)
    return
  }
  // A mug on the opposite end of each desk
  p(ink, -22, -6, 6, 6)
  p(paper, -21, -5, 5, 4)
  p(paper, -16, -4, 2, 2)
  p(wood, -20, -5, 3, 1)
  switch (id) {
    case 'kasey':
      p('#ffedd0', 12, -6, 19, 8)
      p('#c3946e', 21, -6, 1, 8)
      for (const b of [-4, -2, 0]) p(wood, 14, b, 5, 1)
      lamp(x - 31, y, false)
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
  }
}

// Three by five lettering keeps even the longest name on the pixel grid.
const glyphs = {
  A:'25755', B:'65656', C:'34443', D:'65556', E:'74647', F:'74644',
  G:'34553', H:'55755', I:'72227', J:'11152', K:'55655', L:'44447',
  M:'57755', N:'57775', O:'25552', P:'65644', Q:'25573', R:'65655',
  S:'34216', T:'72222', U:'55557', V:'55552', W:'55775', X:'55255',
  Y:'55222', Z:'71247', ' ':'00000'
}
function label(text, x, y) {
  const left = x - text.length * 2
  r('#432932ed', left - 2, y - 2, text.length * 4 + 3, 9)
  Array.from(text.toUpperCase()).forEach((letter, i) => {
    const rows = glyphs[letter] || glyphs[' ']
    for (let j = 0; j < 5; j++) {
      for (let k = 0; k < 3; k++) {
        if (rows[j] & (4 >> k)) r(paper, left + i * 4 + k, y + j)
      }
    }
  })
}

function drawSprite(kind, id, pose, frame, direction, x, y, target = ctx) {
  if (kind === 'character') characters[id](target, x, y, pose, frame, direction)
  if (kind === 'cat') cat(x, y, frame)
  if (kind === 'desk') desk(id, x, y)
}

function render(time) {
  const h = hour()
  const night = h >= 19 || h < 7
  const twilight = h === 7 || h === 18
  room(night, twilight)
  for (const [x, y] of [[9, 57], [202, 59], [306, 105], [24, 137], [232, 155]]) plant(x, y)
  const lamps = [[76, 121], [290, 144], [121, 120]]
  for (const [x, y] of lamps.slice(0, 2)) lamp(x, y, false)
  drawSprite('cat', 'cat', 'idle', Number(time % 6300 > 6100), 'left', 253, 126)
  for (const [id, station] of Object.entries(layout.stations)) {
    const [x, y] = station.desk
    drawSprite('desk', id, 'idle', 0, 'down', x * 16 + 8, y * 16 + 8)
  }
  roster.forEach(({ id, label: name }, i) => {
    const [a, b] = layout.stations[id].seat
    const x = a * 16, y = b * 16
    const frame = motion.matches ? 0 : Math.floor((time + i * 370) / 950) % 2
    drawSprite('character', id, 'idle', frame, 'down', x, y - 13)
    label(name, x + 8, y + 13)
  })
  label('Hot Desk', 264, 93)
  if (night || twilight) {
    r(night ? '#1e205c55' : '#ff70352b', 0, 0, 320, 208)
    for (const [x, y] of lamps) lamp(x, y, true)
  }
  if (!snapshot || snapshot.eventCount === displayedCount) return
  displayedCount = snapshot.eventCount
  document.querySelector('#count').textContent = snapshot?.eventCount ?? 0
  document.querySelector('#last').textContent = snapshot?.lastEvent?.hook_event_name ?? '—'
}

function showRoster() {
  const list = document.querySelector('#roster')
  for (const member of roster) {
    const item = document.createElement('li')
    const button = document.createElement('button')
    const icon = document.createElement('canvas')
    icon.width = 16
    icon.height = 24
    icon.setAttribute('aria-hidden', 'true')
    drawSprite('character', member.id, 'idle', 0, 'down', 0, 0, icon.getContext('2d'))
    const model = document.createElement('small')
    model.textContent = member.model ?? 'Lead'
    button.textContent = member.label
    button.prepend(icon)
    button.append(model)
    button.setAttribute('aria-pressed', member.id === 'kasey')
    button.onclick = () => {
      for (const other of list.querySelectorAll('button')) {
        other.setAttribute('aria-pressed', other === button)
      }
      document.querySelector('#name').textContent = member.label
      document.querySelector('#prop').textContent = member.prop
    }
    item.append(button)
    list.append(item)
  }
  list.querySelector('button').click()
}

function draw() {
  render(motion.matches ? 0 : performance.now())
}

const connection = document.querySelector('#connection')
const events = new EventSource('/events')
events.onopen = () => {
  connection.textContent = 'Connected'
  connection.classList.add('online')
}
events.onerror = () => {
  connection.textContent = 'Disconnected'
  connection.classList.remove('online')
}
events.addEventListener('state', event => {
  snapshot = JSON.parse(event.data)
  draw()
})

roster = await (await fetch('/api/roster')).json()
showRoster()
draw()
motion.addEventListener('change', draw)
setInterval(() => { if (!motion.matches) draw() }, 100)
setInterval(draw, 60000)
