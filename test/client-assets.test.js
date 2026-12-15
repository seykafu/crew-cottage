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
