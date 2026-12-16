const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { normalize } = require('../../lib/normalize')
const { reduce, initialState, selectWatchJobs } = require('../../lib/reducer')
const { snapshot } = require('../../lib/snapshot')
const { createCodexWatcher } = require('../../lib/codex-watcher')
const { serialize, deserialize } = require('../../lib/store')
const roster = require('../../lib/roster')

const T0 = Date.parse('2026-01-15T15:00:00Z')
function freeze(x) {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x)
    Object.values(x).forEach(freeze)
  }
  return x
}

const keys = (value, names) => assert.deepEqual(Object.keys(value).sort(), names.split(' ').sort())
function checkView(view, state) {
  keys(view, 'version epoch seq now day eventCount kasey actors visitors visitorRev board log effects')
  keys(view.kasey, 'status sessions')
  keys(view.board, 'day total rows')
  assert.ok(view.board.total >= 0 && view.eventCount >= 0)
  const known = roster.slice(1).map(m => m.id).concat('visitor')
  for (const r of Object.values(state.runs)) assert.ok(known.includes(r.actor))
  function details(x) {
    if (x.tool) keys(x.tool, 'name short detail at')
    if (x.alert) keys(x.alert, 'kind message at')
  }
  for (const x of view.kasey.sessions) {
    keys(x, 'sid project title status tool openRuns alert lastAt')
    assert.ok(x.openRuns >= 0)
    details(x)
  }
  for (const x of view.actors) {
    keys(x, 'key rev label status count alert bubble runs today latest')
    assert.ok(x.count >= 0 && x.today >= 0)
    if (x.bubble) keys(x.bubble, 'tool detail text')
    if (x.latest) keys(x.latest, 'id title at ok excerpt')
    if (x.alert) keys(x.alert, 'kind message at')
    for (const r of x.runs) {
      keys(r, 'id sid project label title state round startedAt lastEventAt tool toolCount alert note')
      assert.ok(r.toolCount >= 0)
      details(r)
    }
  }
  for (const v of view.visitors) {
    keys(v, 'runId slot label project title state lastEventAt tool alert')
    details(v)
  }
  for (const row of view.board.rows) {
    keys(row, 'actor label count tasks')
    assert.ok(row.count >= 0)
    for (const task of row.tasks) keys(task, 'id title label project at ok durationMs')
  }
  for (const line of view.log) keys(line, 'id at kind actor sid project text')
  for (const e of view.effects) {
    const fields = {
      handoff: 'runId from to' + (e.to === 'visitor' ? ' slot' : ''),
      enter: 'runId slot label', leave: 'runId slot label', done: 'runId actor label ok entryId',
      alert: 'target runId sid kind', footstep: 'who cause'
    }
    keys(e, 't id at ' + fields[e.t])
  }
  assert.doesNotMatch(JSON.stringify(view), /"(cwd|output|resultPath|handback)":|\//)
}

async function replay(name) {
  const lines = fs.readFileSync(path.join(__dirname, '../fixtures', name + '.jsonl'), 'utf8').trim().split('\n')
  const files = new Map(), snapshots = [], effects = []
  let now = T0, state = initialState(now)
  const fake = {
    async stat(file) {
      if (!files.has(file)) throw Object.assign(new Error(), { code: 'ENOENT' })
      return files.get(file)
    },
    async readFile(file, limit) { return files.get(file).text.slice(0, limit) }
  }
  function apply(e) {
    const first = state.next.effect
    state = reduce(freeze(state), freeze(e), now)
    effects.push(...state.effects.filter(x => x.id >= first))
  }
  const watcher = createCodexWatcher({ fs: fake, now: () => now, onResult: apply })
  for (const line of lines) {
    if (!line.trim()) continue
    const x = JSON.parse(line)
    if (x.synthetic) continue
    now = T0 + x.at
    if ('payload' in x) apply(normalize(x.payload, { home: '/home/user' }))
    if (x.tick) apply({ t: 'tick' })
    if (x.file) {
      const { path, mtimeAt, text } = x.file
      if (text === null) files.delete(path)
      else files.set(path, { size: Buffer.byteLength(text), mtimeMs: T0 + mtimeAt, text })
    }
    if (x.poll) await watcher.poll()
    if (x.restart) {
      watcher.stop()
      state = deserialize(serialize(state, now), now).state
    }
    watcher.sync(selectWatchJobs(state))
    const view = snapshot(state, now)
    checkView(view, state)
    snapshots.push(view)
  }
  return { state, snapshots, effects }
}

module.exports = { T0, freeze, replay }
