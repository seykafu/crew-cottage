// The office as a companion on a phone: who is waiting on the owner, what everyone is doing in
// a few words, a stream that comes back after the page slept, and a screen that stays on.
// Everything up to the last few lines is pure: no DOM, no clock, no network of its own.
// Browser: a classic script that defines `CrewCompanion`. Node: `require('../public/companion.js')`.
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  else {
    root.CrewCompanion = api
    api.attach(root)
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const TITLE = 'Crew Cottage'
  const NEEDS_LIMIT = 3          // alerts shown in the strip before "+N more"
  const MESSAGE_CHARS = 140      // of a notification's text
  const STALE_MS = 5000          // hidden for this long, the stream is opened afresh on waking
  const RETRY_MS = [1000, 2000, 5000, 10000]
  const AWAKE_KEY = 'crew-cottage.awake'

  const arr = value => Array.isArray(value) ? value : []
  const rec = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const str = value => typeof value === 'string' ? value : ''
  const num = value => Number.isFinite(value) ? value : null
  const whole = value => Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0

  // One line, cut to `max` characters with an ellipsis.
  function clip(text, max) {
    const points = Array.from(str(text).replace(/\s+/g, ' ').trim())
    return points.length > max ? points.slice(0, max - 1).join('').trimEnd() + '…' : points.join('')
  }

  // How long something has been going on: '40 s', '3 min', '1 h 5 min', '2 d 3 h'.
  function waitText(ms) {
    if (!Number.isFinite(ms)) return ''
    const s = Math.max(0, Math.floor(ms / 1000))
    if (s < 60) return s + ' s'
    const m = Math.floor(s / 60)
    if (m < 60) return m + ' min'
    const h = Math.floor(m / 60)
    if (h < 24) return h + ' h' + (m % 60 ? ' ' + m % 60 + ' min' : '')
    return Math.floor(h / 24) + ' d' + (h % 24 ? ' ' + h % 24 + ' h' : '')
  }
  const since = (now, at) => at === null ? '' : waitText(now - at)

  const titleFor = count => whole(count) ? '(' + whole(count) + ') ' + TITLE : TITLE

  function toolLine(tool) {
    const t = rec(tool)
    return [str(t.short) || str(t.name), str(t.detail)].filter(Boolean).join(' ')
  }

  // ---- Needs you ----

  // What an alert says when the notification came without words of its own.
  const kinds = {
    permission_prompt: 'Waiting for your permission', idle_prompt: 'Waiting for your reply',
    agent_needs_input: 'Needs your input', elicitation_dialog: 'Has a question for you'
  }

  // Everything that is waiting on the owner: a session of his own, a crew member's run, a visitor.
  // `key` is the panel entry to open ('kasey', a crew key or 'visitor').
  function waiting(snapshot) {
    const snap = rec(snapshot), found = []
    const add = (id, key, who, project, alert) => {
      const a = rec(alert)
      found.push({
        id, key, who, project: str(project), at: num(a.at),
        text: clip(a.message, MESSAGE_CHARS) || (Object.hasOwn(kinds, a.kind) ? kinds[a.kind] : 'Needs you')
      })
    }
    for (const session of arr(rec(snap.kasey).sessions).map(rec)) {
      if (session.alert) add('s:' + str(session.sid), 'kasey', 'Session', session.project, session.alert)
    }
    for (const actor of arr(snap.actors).map(rec)) {
      const key = str(actor.key)
      if (!key) continue
      const runs = arr(actor.runs).map(rec).filter(run => run.alert)
      for (const run of runs) add('r:' + str(run.id), key, str(run.label) || str(actor.label) || key, run.project, run.alert)
      if (!runs.length && actor.alert) add('a:' + key, key, str(actor.label) || key, '', actor.alert)
    }
    for (const visitor of arr(snap.visitors).map(rec)) {
      if (visitor.alert) add('r:' + str(visitor.runId), 'visitor', str(visitor.label) || 'Visitor', visitor.project, visitor.alert)
    }
    // Whoever has waited longest comes first, so a new alert never pushes an older one down.
    return found.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  }

  // The strip above the room. `now` is the hub's clock, as `snapshot.now` is.
  // Returns { total, items: [{ id, key, who, project, text, at, waited }], more, title }.
  function needsYou(snapshot, now, limit = NEEDS_LIMIT) {
    const all = waiting(snapshot)
    const shown = all.slice(0, Math.max(1, limit))
    return {
      total: all.length, more: all.length - shown.length, title: titleFor(all.length),
      items: shown.map(item => ({ ...item, waited: since(now, item.at) }))
    }
  }

  // ---- At a glance ----

  // The room in words, for a screen too small to read the sprites on: a row for every session,
  // run and visitor that is doing something, and one line for everybody who is not.
  // `waiting` holds the keys of crew members who have handed a run on and are waiting for it
  // (the scene knows; the snapshot does not say).
  // Returns { rows: [{ id, key, who, project, doing, state, at, time }], idle: { crew, sessions, text } }
  // with `state` one of 'alert', 'working', 'handed', 'lost'.
  function glance(snapshot, now, options = {}) {
    const snap = rec(snapshot), rows = []
    const onHold = new Set(arr(options.waiting))
    const row = (id, key, who, project, state, doing, at) => {
      rows.push({ id, key, who, project: str(project), state, doing, at: num(at), time: since(now, num(at)) })
    }
    // A run's or a visitor's line: needing you, lost, handed over, or at work on something.
    const work = (id, key, who, x) => {
      const tool = rec(x.tool), line = toolLine(x.tool)
      if (x.alert) return row(id, key, who, x.project, 'alert', 'needs you', rec(x.alert).at)
      if (x.state === 'lost') return row(id, key, who, x.project, 'lost', 'lost track', x.lastEventAt)
      if (x.state === 'handed') return row(id, key, who, x.project, 'handed', 'handed over', x.startedAt ?? x.lastEventAt)
      const doing = line || (onHold.has(key) ? 'waiting' : 'thinking')
      row(id, key, who, x.project, 'working', doing, line ? tool.at ?? x.lastEventAt : x.lastEventAt)
    }

    let idleSessions = 0
    for (const session of arr(rec(snap.kasey).sessions).map(rec)) {
      const id = 's:' + str(session.sid), line = toolLine(session.tool), open = whole(session.openRuns)
      if (session.alert) row(id, 'kasey', 'Session', session.project, 'alert', 'needs you', rec(session.alert).at)
      else if (session.status !== 'busy') idleSessions++
      else if (line) row(id, 'kasey', 'Session', session.project, 'working', line, rec(session.tool).at)
      // Its agents' events move `lastAt` too, so a session that waits on them shows no time.
      else if (open) row(id, 'kasey', 'Session', session.project, 'working', 'waiting on ' + open + (open === 1 ? ' run' : ' runs'), null)
      else row(id, 'kasey', 'Session', session.project, 'working', 'thinking', session.lastAt)
    }
    let crew = 0, idleCrew = 0
    for (const actor of arr(snap.actors).map(rec)) {
      const key = str(actor.key)
      if (!key) continue
      crew++
      const runs = arr(actor.runs).map(rec)
      if (!runs.length) idleCrew++
      for (const run of runs) work('r:' + str(run.id), key, str(run.label) || str(actor.label) || key, run)
    }
    for (const visitor of arr(snap.visitors).map(rec)) {
      work('r:' + str(visitor.runId), 'visitor', str(visitor.label) || 'Visitor', visitor)
    }
    // Whoever needs the owner first, the lost last, and otherwise as the room lists them.
    const rank = { alert: 0, working: 1, handed: 1, lost: 2 }
    rows.sort((a, b) => rank[a.state] - rank[b.state])

    const seats = !crew ? '' : idleCrew === crew ? 'Everyone is at the table'
      : idleCrew ? idleCrew + ' at the table' : 'Nobody is at the table'
    const sessions = idleSessions ? idleSessions + (idleSessions === 1 ? ' session idle' : ' sessions idle') : ''
    return { rows, idle: { crew: idleCrew, sessions: idleSessions, text: [seats, sessions].filter(Boolean).join(' · ') } }
  }

  // ---- The event stream ----

  // Keeps one event stream open, and opens a new one when the old one drops or the page wakes up.
  //
  //   open()        -> an EventSource (onopen, onerror, addEventListener('state'), close, readyState)
  //   probe()       -> a promise of the HTTP status of a small request to the office (0: no answer)
  //   onState(s)    <- 'connected' | 'reconnecting'   (it starts as 'connecting')
  //   onSnapshot(value, first)   `first` is true for the first snapshot of each connection: what it
  //                 shows happened while nobody was watching, and must be caught up with, not played
  //   onUnpaired()  <- the office answered 401: this browser's pairing is gone
  //
  // A page that was hidden for `stale` ms or more may have been frozen with the stream still
  // "open" and a queue of old frames behind it. Waking, it drops that stream unread and opens a
  // new one, whose first frame is the office as it is now.
  function createStream({ open, probe, timers, onState, onSnapshot, onUnpaired, retry = RETRY_MS, stale = STALE_MS }) {
    let source = null, generation = 0, state = 'connecting', attempts = 0, timer = null, stopped = false
    function set(next) {
      if (next === state) return
      state = next
      onState(state)
    }
    function drop() {
      generation++
      if (timer !== null) timers.clearTimeout(timer)
      timer = null
      const old = source
      source = null
      try { old?.close() } catch {}
    }
    function connect() {
      drop()
      if (stopped) return
      const mine = generation
      let first = true
      const es = source = open()
      const live = () => {
        attempts = 0
        set('connected')
      }
      es.onopen = () => { if (mine === generation) live() }
      es.onerror = () => { if (mine === generation) lost() }
      es.addEventListener('state', event => {
        if (mine !== generation) return
        let value
        try { value = JSON.parse(event.data) } catch { return }
        live()
        const fresh = first
        first = false
        onSnapshot(value, fresh)
      })
    }
    // The stream ended or never opened. Try again, a little later each time, and meanwhile ask
    // the office why: a 401 means there is nothing to wait for.
    function lost() {
      drop()
      set('reconnecting')
      const mine = generation
      timer = timers.setTimeout(connect, retry[Math.min(attempts, retry.length - 1)])
      attempts++
      Promise.resolve().then(probe).then(status => status, () => 0).then(status => {
        if (status !== 401 || stopped || mine !== generation) return
        stop()
        onUnpaired()
      })
    }
    // The page is visible again (or back from the back-forward cache: `persisted`).
    // Returns true when it opened a new stream.
    function wake({ hiddenMs = 0, persisted = false } = {}) {
      if (stopped) return false
      const suspect = persisted || hiddenMs >= stale
      const open = source?.readyState === 1, trying = source?.readyState === 0
      if (!suspect && (open || trying)) return false
      attempts = 0
      if (state === 'connected') set('reconnecting')
      connect()
      return true
    }
    function stop() {
      stopped = true
      drop()
    }
    return { start: connect, wake, stop, get state() { return state } }
  }

  // ---- Keep the screen on ----

  // The Screen Wake Lock, as a setting that is off until asked for and remembered like the sound.
  // The browser drops the lock whenever the page is hidden; `sync` (call it on visibilitychange)
  // takes it again.  wakeLock: `navigator.wakeLock` or undefined.  changed({ enabled, held, failed })
  function createWakeLock({ storage, wakeLock, visible, changed }) {
    const supported = !!wakeLock && typeof wakeLock.request === 'function'
    let enabled = false
    try { enabled = storage.getItem(AWAKE_KEY) === 'on' } catch {}
    let lock = null, asking = false, failed = false
    const report = () => changed?.({ enabled, held: lock !== null, failed })
    function release() {
      const old = lock
      lock = null
      if (old) Promise.resolve().then(() => old.release()).catch(() => {})
    }
    function sync() {
      if (!supported) return
      if (!enabled || !visible()) {
        if (lock) {
          release()
          report()
        }
        return
      }
      if (lock || asking) return
      asking = true
      Promise.resolve().then(() => wakeLock.request('screen')).then(got => {
        asking = false
        // Switched off, or hidden again, while the request was out.
        if (!enabled || !visible()) return Promise.resolve().then(() => got.release()).catch(() => {})
        lock = got
        failed = false
        got.addEventListener?.('release', () => {
          if (lock !== got) return
          lock = null
          report()
        })
        report()
      }, () => {
        // Refused: a low battery, a browser that will not hold it for this page.
        asking = false
        failed = true
        report()
      })
    }
    function setEnabled(value) {
      enabled = value === true
      failed = false
      try { storage.setItem(AWAKE_KEY, enabled ? 'on' : 'off') } catch {}
      report()
      sync()
    }
    return {
      sync, setEnabled, supported,
      get enabled() { return enabled },
      get held() { return lock !== null }
    }
  }

  // The "Keep screen on" button, which stays hidden where there is no wake lock to take.
  function attach(root) {
    const document = root.document
    const button = document?.querySelector('#awake')
    if (!button) return
    let storage
    try { storage = root.localStorage } catch {}
    const awake = createWakeLock({
      storage, wakeLock: root.navigator?.wakeLock, visible: () => !document.hidden,
      changed({ enabled, failed }) {
        button.setAttribute('aria-pressed', String(enabled))
        button.textContent = enabled && failed ? 'Keep screen on (not now)' : 'Keep screen on'
        button.title = enabled && failed ? 'The browser would not keep the screen on. It is asked again when you come back to the page.' : ''
      }
    })
    if (!awake.supported) return
    button.hidden = false
    button.addEventListener('click', () => awake.setEnabled(!awake.enabled))
    document.addEventListener('visibilitychange', awake.sync)
    button.setAttribute('aria-pressed', String(awake.enabled))
    awake.sync()
  }

  return {
    TITLE, NEEDS_LIMIT, MESSAGE_CHARS, STALE_MS, RETRY_MS, AWAKE_KEY,
    clip, waitText, titleFor, toolLine, waiting, needsYou, glance, createStream, createWakeLock, attach
  }
})
