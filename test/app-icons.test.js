// The home-screen app: its manifest, its icons and the tags that point at them.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { inflateSync } = require('node:zlib')
const { createServer } = require('../server')
const { build, ICONS } = require('../bin/make-icons.js')

const publicDir = path.join(__dirname, '../public')
const read = name => fs.readFileSync(path.join(publicDir, name))
const manifest = JSON.parse(read('manifest.webmanifest'))
const art = JSON.parse(read('assets/manifest.json'))

// An 8-bit RGB PNG as written by bin/make-icons.js: its size and its pixels, one '#rrggbb' each.
function rgb(file) {
  assert.equal(file.toString('hex', 0, 8), '89504e470d0a1a0a')
  assert.equal(file.toString('latin1', 12, 16), 'IHDR')
  const width = file.readUInt32BE(16), height = file.readUInt32BE(20)
  assert.deepEqual([...file.subarray(24, 29)], [8, 2, 0, 0, 0], '8-bit RGB with no alpha channel, not interlaced')
  const data = []
  let ended = false
  for (let offset = 8; offset < file.length;) {
    const length = file.readUInt32BE(offset), type = file.toString('latin1', offset + 4, offset + 8)
    if (type === 'IDAT') data.push(file.subarray(offset + 8, offset + 8 + length))
    ended = type === 'IEND'
    offset += length + 12
  }
  assert.ok(ended)
  const raw = inflateSync(Buffer.concat(data))
  assert.equal(raw.length, (width * 3 + 1) * height)
  const colors = new Set()
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (width * 3 + 1)], 0)
    for (let x = 0; x < width; x++) {
      const i = y * (width * 3 + 1) + 1 + x * 3
      colors.add('#' + raw.toString('hex', i, i + 3))
    }
  }
  return { width, height, raw, colors }
}

test('the icons are the room\'s own pixel art, made by bin/make-icons.js and committed as they come out', () => {
  assert.deepEqual(fs.readdirSync(path.join(publicDir, 'icons')).sort(),
    ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'])
  assert.deepEqual(ICONS.map(icon => [icon.file, icon.size]),
    [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512], ['icon-maskable-512.png', 512]])
  const made = build()
  for (const { file, size, zoom } of ICONS) {
    const saved = rgb(read('icons/' + file))
    assert.equal(saved.width, size, file)
    assert.equal(saved.height, size, file)
    // The same picture the script draws today (compared as pixels: how they are packed may differ
    // from one zlib to the next).
    assert.ok(saved.raw.equals(rgb(made.find(icon => icon.file === file).data).raw), file + ': run `npm run icons`')
    // Nothing but colours the room already uses, the white cat among them.
    for (const color of saved.colors) assert.ok(art.palette.includes(color), file + ' ' + color)
    assert.ok(saved.colors.has('#f4f0e8') && saved.colors.size >= 8, file)
    // Whole art pixels: every zoom-by-zoom block, counted from the middle, is one colour.
    const at = (x, y) => saved.raw.toString('hex', y * (size * 3 + 1) + 1 + x * 3, y * (size * 3 + 1) + 4 + x * 3)
    const first = (size / 2) % zoom
    for (let y = first; y + zoom <= size; y += zoom) {
      for (let x = first; x + zoom <= size; x += zoom) {
        assert.equal(at(x + zoom - 1, y + zoom - 1), at(x, y), file + ' ' + x + ',' + y)
      }
    }
    // The corners are floor, so nothing of her is lost under a rounded mask. On the maskable
    // icon she stays inside the middle four fifths, which is all a launcher has to show.
    for (const [x, y] of [[0, 0], [size - 1, 0], [0, size - 1], [size - 1, size - 1]]) assert.match(at(x, y), /^(d1702d|7f4120)$/, file)
    if (file.includes('maskable')) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          if (Math.hypot(x - size / 2, y - size / 2) > size * 0.4) assert.notEqual(at(x, y), 'f4f0e8', 'fur at ' + x + ',' + y)
        }
      }
    }
  }
  // They are app icons, not room art: the asset manifest and its 32-colour check know nothing of them.
  assert.doesNotMatch(read('assets/manifest.json').toString(), /icon/i)
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'))
  assert.equal(pkg.scripts.icons, 'node bin/make-icons.js')
  assert.deepEqual(pkg.dependencies ?? {}, {})
  assert.deepEqual(pkg.devDependencies ?? {}, {})
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '../bin/make-icons.js'), 'utf8'), /require\('(?!node:|\.\/check-assets\.js')/)
})

test('the manifest and the page describe one full-screen app, with no service worker', () => {
  assert.equal(manifest.name, 'Crew Cottage')
  assert.ok(manifest.short_name.length <= 12, 'fits under an icon')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  for (const icon of manifest.icons) {
    const { width, height } = rgb(read(icon.src.slice(1)))
    assert.equal(icon.sizes, width + 'x' + height, icon.src)
    assert.equal(icon.type, 'image/png')
  }
  const offered = manifest.icons.map(icon => icon.sizes + ' ' + icon.purpose)
  for (const needed of ['192x192 any', '512x512 any', '512x512 maskable']) assert.ok(offered.includes(needed), needed)

  const html = read('index.html').toString(), css = read('style.css').toString()
  for (const tag of [
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">',
    '<meta name="theme-color" content="#172b2b">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
    '<meta name="apple-mobile-web-app-title" content="Crew Cottage">',
    '<link rel="manifest" href="/manifest.webmanifest">',
    '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">',
    '<link rel="icon" type="image/png" href="/icons/icon-192.png">'
  ]) assert.ok(html.includes(tag), tag)
  // One colour for the page, the app's splash screen and its bars.
  assert.equal(manifest.theme_color, '#172b2b')
  assert.equal(manifest.background_color, '#172b2b')
  assert.match(css, /:root \{[^}]*background: #172b2b;/)
  // Nothing sits under the notch, the status bar or the home indicator.
  for (const side of ['top', 'right', 'bottom', 'left']) assert.match(css, new RegExp('env\\(safe-area-inset-' + side + '\\)'))
  assert.match(css, /body::before \{[^}]*height: env\(safe-area-inset-top, 0px\); background: #172b2b;/)
  for (const file of fs.readdirSync(publicDir).filter(name => /\.(js|html)$/.test(name))) {
    assert.doesNotMatch(read(file).toString(), /serviceWorker/, file)
  }
})

test('the office serves the manifest and the icons with their types, on the local address too', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-app-'))
  const app = createServer({ port: 0, userHome: '/home/user', dir, record: false })
  t.after(async () => {
    if (app.server.listening) await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  try { await app.listen() } catch (error) {
    if (error.code === 'EPERM' && error.syscall === 'listen') return t.skip('Sandbox denied loopback listen')
    throw error
  }
  const { port } = app.server.address()
  assert.equal(app.hubAddress(), null, 'no hub mode here')
  const get = url => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: url, agent: false }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(chunks) }))
    }).on('error', reject)
  })
  const served = await get('/manifest.webmanifest')
  assert.equal(served.status, 200)
  assert.equal(served.type, 'application/manifest+json')
  assert.deepEqual(JSON.parse(served.body), manifest)
  for (const { file } of ICONS) {
    const icon = await get('/icons/' + file)
    assert.equal(icon.status, 200, file)
    assert.equal(icon.type, 'image/png', file)
    assert.ok(icon.body.equals(read('icons/' + file)), file)
  }
  const page = await get('/')
  assert.equal(page.status, 200)
  assert.match(page.type, /^text\/html/)
  assert.match(page.body.toString(), /<link rel="manifest" href="\/manifest\.webmanifest">/)
  assert.equal((await get('/companion.js')).type, 'text/javascript; charset=utf-8')
  assert.equal((await get('/icons/nothing.png')).status, 404)
  assert.equal((await get('/pair')).status, 404, 'pairing belongs to hub mode')
})
