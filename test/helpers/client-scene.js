// Helpers for the browser client tests: the pure modules load in Node as CommonJS.
const anim = require('../../public/anim.js')

const actor = (key, fields = {}) => Object.assign({
  key, label: key, status: 'idle', count: 0, alert: null, bubble: null, runs: [], today: 0, latest: null
}, fields)

const snapshot = (fields = {}) => Object.assign({
  version: 1, epoch: 1, seq: 1, now: 100000, kasey: { status: 'idle', sessions: [] },
  actors: [], visitors: [], board: { total: 0, rows: [] }, log: [], effects: []
}, fields)

const tile = thing => [thing.x / anim.TILE, thing.y / anim.TILE]

// Advances in 50 ms steps until `until(scene)` is true. Returns every scene on the way.
function run(scene, snap, until, { reduced = false, limit = 2000 } = {}) {
  const scenes = []
  for (let i = 0; i < limit; i++) {
    scene = anim.advance(scene, snap, [], 50, reduced)
    scenes.push(scene)
    if (until(scene)) return scenes
  }
  throw new Error('the scene never got there')
}

module.exports = { anim, actor, snapshot, tile, run }
