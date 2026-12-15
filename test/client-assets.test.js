const test = require('node:test')
const assert = require('node:assert/strict')
const { validate, lookup } = require('../public/assets')
const { advance } = require('../public/anim')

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

test('renderer repeats logical tiles and draws only available decor and stands', () => {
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
    document: { querySelector: () => canvas }, matchMedia: () => ({ matches: false }),
    URLSearchParams, location: { search: '?procedural=1&hour=12' }, innerWidth: 800,
    performance, addEventListener() {}
  })
  // Run the drawing code without starting the event stream or timers.
  vm.runInContext(source.slice(source.indexOf('const { layout'), source.indexOf('function play('))
    .replace('export { layout }', ''), env)
  vm.runInContext('optionalDecor()', env)
  assert.deepEqual(fills, [])
  assert.deepEqual(calls, [])
  const sizes = { lantern: [12, 18], scroll: [14, 30], shoji: [32, 40], bonsai: [16, 16],
    tea_set: [16, 10], coat_rack: [14, 34], umbrella_stand: [10, 16] }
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
    assert.equal(calls.length, 220)
    assert.deepEqual(calls[19], [0, 0, 16 * scale, 48 * scale, 304, 0, 16, 48])
    assert.deepEqual(calls.at(-1), [0, 0, 16 * scale, 16 * scale, 304, 192, 16, 16])
    assert.equal(ctx.imageSmoothingEnabled, false)
  }
})
