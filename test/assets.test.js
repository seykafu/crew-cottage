const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { deflateSync } = require('node:zlib')

function chunk(name, data = Buffer.alloc(0)) {
  const buf = Buffer.alloc(data.length + 12)
  buf.writeUInt32BE(data.length)
  buf.write(name, 4)
  data.copy(buf, 8)
  let crc = -1
  for (const byte of buf.subarray(4, -4)) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  buf.writeUInt32BE(~crc >>> 0, data.length + 8)
  return buf
}

function png(width, height, data, indexed = false) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = indexed ? 3 : 6
  const chunks = [Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header)]
  if (indexed) chunks.push(chunk('PLTE', Buffer.from('123456abcdef', 'hex')), chunk('tRNS', Buffer.from([0])))
  return Buffer.concat([...chunks, chunk('IDAT', deflateSync(data)), chunk('IEND')])
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cottage-png-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const manifest = { version: 1, tile: 16, palette: ['#abcdef'],
    tiles: { image: 'tileset.png', frames: { floor: [0, 0, 16, 16] } } }
  function write(name, data) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), data)
  }
  function run() {
    write('manifest.json', JSON.stringify(manifest))
    return spawnSync(process.execPath, [require.resolve('../bin/check-assets.js'), dir], { encoding: 'utf8' })
  }
  const pixels = Buffer.alloc(17 * 16)
  pixels[2] = 1
  write('tileset.png', png(16, 16, pixels, true))
  return { run, write, manifest }
}

test('indexed transparency, RGBA Sub and Paeth filters, shared palette and character counts', t => {
  const { write, run, manifest } = fixture(t)
  const rows = Buffer.alloc(65 * 24)
  rows.set([1, 171, 205, 239, 255])
  for (let i = 1; i < 24; i++) rows[i * 65] = 4
  write('person.png', png(16, 24, rows))
  const animations = {}
  for (const name of ['walk_left', 'walk_right', 'walk_up', 'walk_down', 'idle', 'sit', 'celebrate']) {
    animations[name] = Array(name.startsWith('walk') ? 4 : 2).fill([0, 0, 16, 24])
  }
  manifest.characters = { builder: { image: 'person.png', frameWidth: 16, frameHeight: 24, animations } }
  const valid = run()
  assert.equal(valid.status, 0, valid.stderr)
  assert.match(valid.stdout, /2 PNGs, 1 opaque/)
  animations.sit = []
  animations.idle[0] = [0, 1, 16, 24]
  manifest.palette = ['#123456']
  const invalid = run()
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /sit expected at least one/)
  assert.match(invalid.stderr, /idle.*out of bounds/)
  assert.match(invalid.stderr, /Missing from palette.*abcdef/)
})

test('checker reports out-of-bounds tiles and missing files together', t => {
  const { manifest, run } = fixture(t)
  manifest.tiles.frames.cat = [1, 0, 23, 14]
  manifest.audio = { music: 'missing.m4a' }
  const result = run()
  assert.equal(result.status, 1)
  assert.match(result.stderr, /cat out of bounds/)
  assert.match(result.stderr, /missing.m4a/)
  manifest.tiles.image = 'missing.png'
  assert.match(run().stderr, /missing.png/)
})

test('checker rejects more than 32 distinct opaque colours and invalid PNGs', t => {
  const { write, run } = fixture(t)
  const row = [0]
  for (let i = 0; i < 33; i++) row.push(i, 0, 0, 255)
  write('tileset.png', png(33, 1, Buffer.from(row)))
  const result = run()
  assert.equal(result.status, 1)
  assert.match(result.stderr, /33 opaque colours/)
  write('tileset.png', 'invalid')
  assert.match(run().stderr, /Invalid PNG signature/)
})

test('checker scales tile and character dimensions and accepts variable frame counts', t => {
  const { write, run, manifest } = fixture(t)
  const rows = Buffer.alloc(65 * 96)
  rows[1] = 1
  write('tileset.png', png(64, 96, rows, true))
  manifest.scale = 2
  manifest.tile = 32
  manifest.tiles.frames = { floor: [0, 0, 32, 32], shoji: [0, 0, 64, 80] }
  const animations = {}
  for (const name of ['walk_left', 'walk_right', 'walk_up', 'walk_down', 'idle', 'sit', 'celebrate']) {
    animations[name] = Array(name === 'walk_left' ? 6 : 1).fill([0, 0, 32, 48])
  }
  manifest.characters = { kasey: { image: 'tileset.png', frameWidth: 32, frameHeight: 48, animations } }
  const valid = run()
  assert.equal(valid.status, 0, valid.stderr)
  animations.walk_left[5] = [0, 0, 16, 24]
  manifest.tiles.frames.shoji[3] = 40
  manifest.tiles.frames.floor[2] = 16
  const invalid = run()
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /walk_left\[5\].*32x48/)
  assert.match(invalid.stderr, /shoji.*64x80/)
  assert.match(invalid.stderr, /floor.*32x32/)
})

test('checker rejects intermediate alpha', t => {
  const { write, run } = fixture(t)
  const rows = Buffer.alloc(65 * 16)
  rows[4] = 128
  write('tileset.png', png(16, 16, rows))
  assert.match(run().stderr, /alpha 0 or 255/)
})

test('checker accepts the meeting table tiles and the dog, and notes art made to an older footprint', t => {
  const { write, run, manifest } = fixture(t)
  const rows = Buffer.alloc((192 + 1) * 92)
  rows[1] = 1
  write('tileset.png', png(192, 92, rows, true))
  manifest.tiles.frames = { floor: [0, 0, 16, 16], meeting_table: [0, 0, 144, 72], meeting_gate: [0, 0, 24, 26],
    dog: [0, 0, 24, 18], chalkboard: [0, 0, 88, 34], rug: [0, 0, 192, 92], table: [0, 0, 88, 24] }
  const fresh = run()
  assert.equal(fresh.status, 0, fresh.stderr)
  assert.doesNotMatch(fresh.stdout, /older footprint/)
  manifest.tiles.frames.chalkboard = [0, 0, 53, 32]
  manifest.tiles.frames.rug = [0, 0, 134, 57]
  const old = run()
  assert.equal(old.status, 0, old.stderr)
  assert.match(old.stdout, /older footprint: chalkboard is 53x32, now 88x34/)
  assert.match(old.stdout, /older footprint: rug is 134x57, now 192x92/)
  manifest.tiles.frames.meeting_table = [0, 0, 112, 72]
  manifest.tiles.frames.dog = [0, 0, 24, 19]
  manifest.tiles.frames.meeting_gate = [176, 70, 24, 26]
  const invalid = run()
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /meeting_table invalid rectangle \(expected 144x72\)/)
  assert.match(invalid.stderr, /dog invalid rectangle \(expected 24x18\)/)
  assert.match(invalid.stderr, /meeting_gate out of bounds/)
})

test('the shipped chalkboard art is plain slate wherever the counts are written', t => {
  const dir = path.join(__dirname, '../public/assets')
  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  } catch {
    return t.skip('no manifest: the board is procedural')
  }
  const rect = manifest.tiles?.frames?.chalkboard
  if (!rect) return t.skip('no chalkboard art: the board is procedural')
  const { decode } = require('../bin/check-assets.js')
  const { boardSlates } = require('../public/anim.js')
  const scale = manifest.scale ?? 1
  const slate = boardSlates[rect[2] / scale + 'x' + rect[3] / scale]
  assert.ok(slate, 'the renderer knows the slate of a ' + rect[2] / scale + 'x' + rect[3] / scale + ' board')
  const image = decode(fs.readFileSync(path.join(dir, manifest.tiles.image)), new Set())
  const colours = new Map()
  for (let y = slate.y * scale; y < (slate.y + slate.h) * scale; y++) {
    for (let x = slate.x * scale; x < (slate.x + slate.w) * scale; x++) {
      const colour = image.colorAt(rect[0] + x, rect[1] + y)
      colours.set(colour, (colours.get(colour) ?? 0) + 1)
    }
  }
  // One flat colour: no frame, chalk, duster or tray inside the rectangle the counts are laid out in.
  assert.deepEqual([...colours.values()], [slate.w * slate.h * scale * scale], 'colours on the slate: ' + [...colours.keys()].join(' '))
  assert.notEqual([...colours.keys()][0], null)
})

test('checker accepts an optional cat_blink with the same footprint as cat', t => {
  const { run, write, manifest } = fixture(t)
  const pixels = Buffer.alloc(93 * 28)
  pixels[1] = 1
  write('tileset.png', png(92, 28, pixels, true))
  manifest.scale = 2
  manifest.tile = 32
  const frames = { cat: [0, 0, 46, 28] }
  manifest.tiles.frames = frames
  assert.equal(run().status, 0)
  frames.cat_blink = [46, 0, 46, 28]
  assert.equal(run().status, 0)
  frames.cat_blink = [46, 0, 44, 28]
  const invalid = run()
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /cat_blink invalid rectangle \(expected 46x28\)/)
})

test('checker: the pet sheets and cat_bed are optional, and exact when they are there', t => {
  const { run, write, manifest } = fixture(t)
  // One opaque pixel of the palette's colour in an otherwise clear indexed image.
  const indexed = (width, height) => {
    const rows = Buffer.alloc((width + 1) * height)
    rows[1] = 1
    return png(width, height, rows, true)
  }
  write('tileset.png', indexed(138, 28))
  manifest.scale = 2
  manifest.tile = 32
  manifest.tiles.frames = { cat: [0, 0, 46, 28], cat_blink: [46, 0, 46, 28] }
  // Neither: today's manifest.
  const neither = run()
  assert.equal(neither.status, 0, neither.stderr)
  assert.doesNotMatch(neither.stdout, /sheet/)

  // The empty bed has the footprint of the cat's.
  manifest.tiles.frames.cat_bed = [92, 0, 46, 28]
  assert.equal(run().status, 0)
  manifest.tiles.frames.cat_bed = [92, 0, 46, 26]
  const bed = run()
  assert.equal(bed.status, 1)
  assert.match(bed.stderr, /cat_bed invalid rectangle \(expected 46x28\)/)
  manifest.tiles.frames.cat_bed = [92, 0, 46, 28]

  // Declared before the art is in the folder: a note, not an error.
  const rows = ['walk_down', 'walk_up', 'walk_left', 'walk_right', 'sit', 'sleep']
  const sheet = name => ({ image: 'pets/' + name + '.png', frameWidth: 48, frameHeight: 40,
    animations: Object.fromEntries(rows.map((row, r) => [row, [0, 1, 2, 3].map(i => [i * 48, r * 40, 48, 40])])) })
  manifest.pets = { khione: sheet('khione'), oreo: sheet('oreo') }
  const early = run()
  assert.equal(early.status, 0, early.stderr)
  assert.match(early.stdout, /1 PNGs/)
  assert.match(early.stdout, /no sheet for khione yet \(pets\/khione\.png\), drawn in code/)
  assert.match(early.stdout, /no sheet for oreo yet/)

  // In the folder: 192 by 240, counted with the rest.
  write('pets/khione.png', indexed(192, 240))
  const one = run()
  assert.equal(one.status, 0, one.stderr)
  assert.match(one.stdout, /2 PNGs/)
  assert.doesNotMatch(one.stdout, /no sheet for khione/)
  assert.match(one.stdout, /no sheet for oreo yet/)
  write('pets/oreo.png', indexed(192, 240))
  const both = run()
  assert.equal(both.status, 0, both.stderr)
  assert.match(both.stdout, /3 PNGs, 1 opaque/)
  assert.doesNotMatch(both.stdout, /no sheet/)

  // The wrong size, either way, is refused by name.
  for (const [width, height] of [[192, 200], [96, 120], [200, 240], [384, 480]]) {
    write('pets/oreo.png', indexed(width, height))
    const wrong = run()
    assert.equal(wrong.status, 1, width + 'x' + height)
    assert.match(wrong.stderr, new RegExp('pets/oreo\\.png: ' + width + 'x' + height + ', expected 192x240'))
    assert.doesNotMatch(wrong.stderr, /khione/)
  }
  // So are a colour off the palette, soft alpha, a cell out of place and a sheet for a third pet.
  const rgba = (r, g, b, a) => {
    const data = Buffer.alloc((192 * 4 + 1) * 240)
    data.set([r, g, b, a], 1)
    return png(192, 240, data)
  }
  write('pets/oreo.png', rgba(1, 2, 3, 255))
  assert.match(run().stderr, /Missing from palette: #010203/)
  write('pets/oreo.png', rgba(171, 205, 239, 128))
  assert.match(run().stderr, /alpha 0 or 255/)
  write('pets/oreo.png', rgba(171, 205, 239, 255))
  assert.equal(run().status, 0)
  manifest.pets.oreo.animations.sleep[3] = [144, 160, 48, 40]
  assert.match(run().stderr, /oreo\.sleep\[3\] expected at 144,200/)
  manifest.pets.oreo = sheet('oreo')
  manifest.pets.oreo.frameHeight = 48
  assert.match(run().stderr, /oreo expected 48x40 frame size/)
  manifest.pets.oreo = sheet('oreo')
  manifest.pets.rex = sheet('oreo')
  assert.equal(run().status, 1)
  delete manifest.pets.rex
  assert.equal(run().status, 0)
})
