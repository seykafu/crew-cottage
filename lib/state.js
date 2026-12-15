const { normalize } = require('./normalize')
const { reduce, selectWatchJobs } = require('./reducer')
const { snapshot, historyFor } = require('./snapshot')
const { createStore } = require('./store')
const { createCodexWatcher } = require('./codex-watcher')
const { TICK_MS } = require('./constants')

function createState({ home, dir, now, timers, fs, record = process.env.CREW_COTTAGE_RECORD === '1' }) {
  const { setTimeout, clearTimeout, setInterval, clearInterval } = timers
  const store = createStore({ dir, fs, now, setTimer: setTimeout, clearTimer: clearTimeout })
  const listeners = new Set()
  let state, tick, notice = null, closed = false, queue = Promise.resolve()
  let raw = Promise.resolve()

  function enqueue(work) {
    if (!closed) queue = queue.then(work).catch(error => console.error('Cottage event:', error.message))
    return queue
  }

  // Polling shares the hook queue. Apply results inside that queue slot so a
  // same-path launch cannot supersede the run before its result is consumed.
  const results = []
  const watcher = createCodexWatcher({
    fs: {
      stat: file => fs.stat(file),
      async readFile(file, max) {
        if (!fs.open) return fs.readFile(file, max)
        const handle = await fs.open(file, 'r')
        try {
          const stat = await handle.stat()
          if (!stat.isFile()) return null
          const bytes = Buffer.alloc(Math.min(stat.size, max))
          let offset = 0
          while (offset < bytes.length) {
            const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
            if (!bytesRead) break
            offset += bytesRead
          }
          return bytes.toString('utf8', 0, offset)
        } finally { await handle.close() }
      }
    },
    now, setTimer: (fn, delay) => setTimeout(() => enqueue(() => poll(fn)), delay),
    clearTimer: clearTimeout, onResult: ev => results.push(ev)
  })
  async function poll(fn = watcher.poll) {
    await fn()
    for (const ev of results.splice(0)) apply(ev, now())
  }

  function apply(ev, at) {
    const next = reduce(state, ev, at)
    if (state === next) return
    state = next
    store.save(state)
    watcher.sync(selectWatchJobs(state))
    if (notice === null && !closed) notice = setTimeout(() => {
      notice = null
      for (const listener of listeners) listener()
    }, 50)
  }

  // `device` is set by the hub listener for events that came from another computer.
  function applyEvent(payload, device) {
    const at = now()
    return enqueue(async () => {
      if (record) {
        try {
          const line = JSON.stringify({ receivedAt: new Date(at).toISOString(), payload, device }) + '\n'
          raw = store.appendRaw(line).catch(error => console.error('Event log:', error.message))
        } catch (error) { console.error('Event log:', error.message) }
      }
      const ev = normalize(payload, { home, device })
      if (ev.t === 'codex.call' && ev.phase === 'pre' && ev.job.resultPath &&
          selectWatchJobs(state).some(j => j.resultPath === ev.job.resultPath)) {
        await poll(() => watcher.poll(ev.job.resultPath))
      }
      apply(ev, at)
    })
  }

  return {
    async init() {
      state = await store.load()
      watcher.sync(selectWatchJobs(state))
      tick = setInterval(() => enqueue(() => apply({ t: 'tick' }, now())), TICK_MS)
    },
    applyEvent,
    snapshot: () => snapshot(state, now()),
    history: actor => historyFor(state, actor),
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async close() {
      closed = true
      clearInterval(tick)
      if (notice !== null) clearTimeout(notice)
      await queue
      watcher.stop()
      await Promise.all([store.flush(), raw])
    }
  }
}

module.exports = { createState }
