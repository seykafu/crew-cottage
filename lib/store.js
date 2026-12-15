const path = require('node:path')
const C = require('./constants')
const roster = require('./roster')
const { initialState, reduce, rebuildIndex, enforceLimits } = require('./reducer')
const { dayKey } = require('./time')
const { clean, validId, actorOf } = require('./normalize')

function serialize(state, now) {
  const { index, effects, ...saved } = state
  return JSON.stringify({ schema: 1, savedAt: now, state: saved })
}

// Reconstruct only declared fields, including inside nested objects.
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x)
const check = test => x => {
  if (!test(x)) throw new TypeError('Invalid persisted field')
  return x
}
const nullable = parse => x => x === null ? null : parse(x)
const shape = fields => x => {
  check(object)(x)
  return Object.fromEntries(Object.entries(fields).map(([k, parse]) => [k, parse(x[k])]))
}
const oneOf = (...values) => check(x => values.includes(x))
const bool = check(x => typeof x === 'boolean')
const time = check(x => Number.isFinite(x) && Math.abs(x) <= 8640000000000000)
const count = check(x => Number.isSafeInteger(x) && x >= 0 && x < Number.MAX_SAFE_INTEGER)
const id = check(validId)
const numbered = prefix => check(x => validId(x) && x[0] === prefix && /^[1-9]\d*$/.test(x.slice(1)) && Number.isSafeInteger(+x.slice(1) + 1))
const day = check(x => typeof x === 'string' && /^\d{4}-\d\d-\d\d$/.test(x))
const text = (limit, multiline = false) => x => clean(check(v => typeof v === 'string')(x), limit, { multiline })
const label = text(C.LABEL_MAX), message = text(C.MESSAGE_MAX), output = text(C.OUTPUT_MAX, true)
const actors = [...roster.slice(1).map(m => m.id), 'visitor']
const actor = oneOf(...actors)
const tool = nullable(shape({ id: nullable(id), name: label, short: label, detail: text(C.DETAIL_MAX), at: time }))
const alert = nullable(shape({ kind: label, message, at: time }))
const session = shape({
  sid: id, project: label, cwd: nullable(text(1024)), title: label, firstAt: time, lastAt: time,
  busy: bool, ended: bool, tool, alert
})
const codex = nullable(shape({
  script: oneOf('codex','task'), tier: oneOf('astra','sol'), resume: bool, readOnly: bool,
  promptName: label, resultPath: nullable(check(x => typeof x === 'string' && x.length <= 16384 && path.isAbsolute(x) && !x.includes('\0'))),
  watch: bool, gone: bool, pendingError: message
}))
const run = shape({
  id: numbered('r'), kind: oneOf('agent','visitor','codex'), actor, label, agentType: label,
  sid: id, project: label, origin: oneOf('launch','orphan'), from: oneOf('kasey', ...actors),
  parent: nullable(numbered('r')), toolUseId: nullable(id), title: label, background: nullable(bool),
  launchedAt: time, agentId: nullable(id), state: oneOf('handed','working','lost','done','failed'),
  unconfirmed: bool, round: count, startedAt: time, lastEventAt: time, finishedAt: nullable(time),
  tool, toolCount: count, alert, handback: nullable(output), entryId: nullable(numbered('e')),
  note: label, slot: nullable(count), codex
})
const entry = shape({
  id: numbered('e'), runId: numbered('r'), round: count, actor, label, sid: id, project: label,
  title: label, startedAt: time, finishedAt: time, day, ok: bool, reason: message, output: nullable(output),
  excerpt: text(C.EXCERPT_MAX, true), truncated: bool, rank: oneOf(1,2,3)
})
const meta = shape({
  threadId: label, touchedFiles: x => check(Array.isArray)(x).slice(0, 50).map(text(200))
})
const log = shape({
  id: numbered('l'), at: time, kind: oneOf('handoff','start','done','failed','lost','revived','alert','visitor','session','dropped'),
  actor: oneOf('kasey', ...actors), sid: id, project: label, text: message
})

function attempt(parse, value, fallback = null) {
  try { return parse(value) } catch { return fallback }
}

function restore(raw, now) {
  const s = initialState(now)
  s.epoch = time(raw.epoch)
  s.day = s.board.day = day(raw.day)
  s.seq = attempt(count, raw.seq, 0)
  s.eventCount = attempt(count, raw.eventCount, 0)
  for (const name of Object.keys(s.next)) s.next[name] = Math.max(1, attempt(count, raw.next[name], 1))
  function advance(name, id) {
    if (id) s.next[name] = Math.max(s.next[name], +id.slice(1) + 1)
  }
  if (Array.isArray(raw.superseded)) {
    s.superseded = raw.superseded.slice(-C.MAX_RUNS).filter(key => {
      if (typeof key !== 'string') return false
      const parts = key.split('|')
      return parts.length === 2 && parts.every(validId)
    })
  }
  for (const [sid, value] of Object.entries(raw.sessions)) {
    const x = attempt(session, value)
    if (x && x.sid === sid) s.sessions[sid] = x
  }
  for (const [key, value] of Object.entries(raw.runs)) {
    const r = attempt(run, value)
    if (!r || key !== r.id || !r.round) continue
    const closed = ['done','failed'].includes(r.state)
    if (closed !== (r.finishedAt !== null) || closed !== !!r.entryId || (!closed && !s.sessions[r.sid])) continue
    if (r.kind === 'codex') {
      if (r.actor !== 'codex' || !r.codex || r.codex.watch !== !!r.codex.resultPath) continue
    } else if (r.codex || actorOf(r.agentType)?.actor !== r.actor || actorOf(r.agentType)?.kind !== r.kind) continue
    if (r.codex && !r.codex.watch && typeof value.codex.fingerprint === 'string' &&
        /^[a-f0-9]{64}$/.test(value.codex.fingerprint)) r.codex.fingerprint = value.codex.fingerprint
    // Older saves have no explicit board contribution marker.
    r.countedDay = r.state === 'done'
      ? attempt(nullable(day), value.countedDay, dayKey(r.finishedAt)) : null
    s.runs[key] = r
    advance('run', key)
    advance('entry', r.entryId)
  }
  for (const name of actors) {
    const revision = attempt(count, raw.revisions?.[name], 0)
    if (revision) s.revisions[name] = Math.min(revision, s.seq)
    if (Object.hasOwn(raw.board.counts, name)) s.board.counts[name] = attempt(count, raw.board.counts[name], 0)
    if (!Array.isArray(raw.history[name])) continue
    const entries = s.history[name] = []
    for (const value of raw.history[name]) {
      const x = attempt(entry, value)
      if (!x || x.actor !== name || !x.round) continue
      if (name === 'codex' && !(x.meta = attempt(meta, value.meta))) continue
      if (entries.length >= C.FULL_OUTPUT_KEEP) x.output = null
      entries.push(x)
      advance('run', x.runId)
      advance('entry', x.id)
      if (entries.length === C.HISTORY_MAX) break
    }
  }
  for (const value of raw.log) {
    const line = attempt(log, value)
    if (!line) continue
    advance('log', line.id)
    s.log.push(line)
    if (s.log.length === C.LOG_MAX) break
  }
  enforceLimits(s, r => delete s.runs[r.id])
  rebuildIndex(s)
  return reduce(s, { t: 'tick' }, now)
}

function decode(text, now) {
  const fresh = recovered => ({ state: initialState(now), recovered })
  try {
    const data = JSON.parse(text)
    if (!object(data) || !Object.hasOwn(data, 'schema')) return fresh('corrupt')
    if (data.schema !== 1) return { ...fresh('schema'), schema: data.schema }
    const s = data.state
    if (!object(s) || s.schema !== 1 || !Number.isFinite(data.savedAt) || !Array.isArray(s.log) ||
        ![s.runs,s.sessions,s.history,s.next,s.board,s.board?.counts].every(object)) return fresh('corrupt')
    return { state: restore(s, now), recovered: null, previousSeq: s.seq }
  } catch {
    return fresh('corrupt')
  }
}

function deserialize(text, now) {
  const { state, recovered } = decode(text, now)
  return { state, recovered }
}

function createStore({ dir, fs, now, setTimer, clearTimer, debounceMs = C.SAVE_DEBOUNCE_MS, maxWaitMs = C.SAVE_MAX_WAIT_MS }) {
  const file = name => path.join(dir, name)
  const target = file('state.json')
  const temp = target + '.tmp'
  const log = file('raw-events.jsonl')
  let timer = null, dirty = null, first = null, writing = null
  async function load() {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 })
    if (process.platform !== 'win32') {
      await fs.chmod(dir, 0o700).catch(() => {})
      await Promise.all([target, temp, log].map(name => fs.chmod(name, 0o600).catch(() => {})))
    }
    let text
    try { text = await fs.readFile(target, 'utf8') } catch (error) {
      if (error.code !== 'ENOENT') throw error
      const state = initialState(now())
      await write(state)
      return state
    }
    const stamp = now()
    const { state, recovered, previousSeq, schema } = decode(text, stamp)
    if (!recovered) {
      // Persist any timeout or day rollover applied by the load-time tick.
      if (state.seq !== previousSeq) save(state)
      return state
    }
    if (recovered === 'schema') {
      const n = schema
      await fs.rename(target, file('state.schema-' + (Number.isSafeInteger(n) ? n : 'unknown') + '-' + stamp + '.json'))
    } else {
      await fs.rename(target, file('state.corrupt-' + stamp + '.json'))
      console.error('Crew Cottage set aside corrupt state.json')
      const corrupt = (await fs.readdir(dir)).filter(x => /^state\.corrupt-\d+\.json$/.test(x))
      corrupt.sort((a,b) => Number(b.slice(14,-5)) - Number(a.slice(14,-5)))
      for (const old of corrupt.slice(3)) await fs.unlink(file(old))
    }
    return state
  }
  async function write(state) {
    const text = serialize(state, now())
    const handle = await fs.open(temp, 'w', 0o600)
    try {
      await handle.writeFile(text)
      await handle.sync()
    } finally { await handle.close() }
    await fs.rename(temp, target)
  }
  async function flush() {
    if (timer !== null) clearTimer(timer)
    timer = null
    while (dirty || writing) {
      if (!writing) {
        const latest = dirty
        dirty = first = null
        writing = write(latest).catch(error => {
          dirty ??= latest
          throw error
        }).finally(() => { writing = null })
      }
      await writing
    }
  }
  function save(state) {
    dirty = state
    if (writing) return
    first ??= now()
    if (timer !== null) clearTimer(timer)
    timer = setTimer(() => flush().catch(error => console.error('State save:', error.message)),
      Math.max(0, Math.min(debounceMs, first + maxWaitMs - now())))
  }
  let raw = Promise.resolve()
  function appendRaw(line) {
    const append = raw.then(async () => {
      let size = 0
      try { size = (await fs.stat(log)).size } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      if (size && size + Buffer.byteLength(line) > C.RAW_ROTATE_BYTES) {
        await fs.rename(log, file('raw-events.1.jsonl'))
      }
      await fs.appendFile(log, line, { mode: 0o600 })
    })
    raw = append.catch(() => {})
    return append
  }
  return { load, save, flush, appendRaw }
}

module.exports = { serialize, deserialize, createStore }
