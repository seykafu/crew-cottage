#!/usr/bin/env node
'use strict'

// Writes the app icons (Add to Home Screen, the installed app, the browser tab) to public/icons/.
// They are made from the room's own art: Khione, read out of her sheet in public/assets by the
// frame the manifest names, sitting on the meeting table's octagon in the room's own colours,
// all enlarged in whole pixels. Run it again
// after the art changes: `npm run icons`. The PNGs are committed, so the office never runs this.
//
// These are app icons, not room art: they live outside public/assets and outside its manifest,
// and `npm run check-assets` does not count their colours.

const fs = require('node:fs')
const path = require('node:path')
const { deflateSync } = require('node:zlib')
const { decode } = require('./check-assets.js')

const assets = path.join(__dirname, '../public/assets')
const out = path.join(__dirname, '../public/icons')

// name, side in pixels, how many pixels one pixel of the art becomes.
// The maskable one keeps her inside the middle four fifths, which is all a launcher may show.
const ICONS = [
  { file: 'apple-touch-icon.png', size: 180, zoom: 4 },
  { file: 'icon-192.png', size: 192, zoom: 4 },
  { file: 'icon-512.png', size: 512, zoom: 12 },
  { file: 'icon-maskable-512.png', size: 512, zoom: 10 }
]
// The room's own colours, each checked against the palette in the manifest: the floorboards
// and the seam between them, the meeting table's top, its worn edge and its outline.
const INK = { floor: '#d1702d', seam: '#7f4120', top: '#daa150', edge: '#b67438', line: '#45171b', shade: '#a45426' }

const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n >>> 0
})
function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC[(c ^ byte) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const head = Buffer.alloc(4), tail = Buffer.alloc(4)
  head.writeUInt32BE(data.length)
  tail.writeUInt32BE(crc32(body))
  return Buffer.concat([head, body, tail])
}
// An opaque 8-bit RGB PNG from `pixel(x, y) -> '#rrggbb'`. No alpha: iOS fills a see-through
// touch icon with black.
function png(size, pixel) {
  const stride = size * 3 + 1
  const raw = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) raw.write(pixel(x, y).slice(1), y * stride + 1 + x * 3, 'hex')
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
  ])
}

// Khione sitting in the middle of an octagon of table top, on the floorboards. Everything is
// laid out in art pixels counted from the middle of the icon, so every size is the same picture.
function build() {
  const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'))
  for (const color of Object.values(INK)) {
    if (!manifest.palette.includes(color)) throw Error(color + ' is not in the art palette')
  }
  const cat = decode(fs.readFileSync(path.join(assets, manifest.pets.khione.image)), new Set())
  const [cx, cy, cw, ch] = manifest.pets.khione.animations.sit[0]
  // The part of her frame that is her.
  let x0 = cw, x1 = -1, y0 = ch, y1 = -1
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      if (!cat.colorAt(cx + x, cy + y)) continue
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
  }
  if (x1 < 0) throw Error('Khione\'s sitting frame is empty')
  const w = x1 - x0 + 1, h = y1 - y0 + 1

  return ICONS.map(({ file, size, zoom }) => {
    const half = size / 2 / zoom
    const reach = Math.round(half * 0.84)             // the octagon, from its middle to a side
    const within = (gx, gy, r) => {
      const ax = Math.abs(gx + 0.5), ay = Math.abs(gy + 0.5)
      return ax <= r && ay <= r && ax + ay <= r * Math.SQRT2
    }
    const data = png(size, (x, y) => {
      const gx = Math.floor((x - size / 2) / zoom), gy = Math.floor((y - size / 2) / zoom)
      const ax = gx + Math.floor(w / 2), ay = gy + Math.floor(h / 2) + 1
      const fur = ax >= 0 && ax < w && ay >= 0 && ay < h && cat.colorAt(cx + x0 + ax, cy + y0 + ay)
      if (fur) return fur
      // Her shadow: an oval about the row her feet stand on.
      const sx = (ax - w / 2 + 0.5) / (w * 0.47), sy = (ay - h + 1) / 2.2
      if (sx * sx + sy * sy <= 1) return INK.edge
      if (within(gx, gy, reach - 2)) return (gy + 400) % 9 === 4 ? INK.edge : INK.top
      if (within(gx, gy, reach - 1)) return INK.edge
      if (within(gx, gy, reach)) return INK.line
      return (gy + 400) % 8 === 0 ? INK.seam : INK.floor
    })
    return { file, size, data }
  })
}

if (require.main === module) {
  fs.mkdirSync(out, { recursive: true })
  for (const { file, size, data } of build()) {
    fs.writeFileSync(path.join(out, file), data)
    console.log(file + ': ' + size + 'x' + size + ', ' + data.length + ' bytes')
  }
}

module.exports = { build, ICONS }
