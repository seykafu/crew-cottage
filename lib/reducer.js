const C = require('./constants')
const { dayKey } = require('./time')
const { actorOf, clean, validId } = require('./normalize')

function initialState(now) {
  const day = dayKey(now)
  return {
    schema: 1, epoch: now, seq: 0, eventCount: 0, day,
    next: { run: 1, effect: 1, log: 1, entry: 1 },
    sessions: {}, runs: {}, index: { tool: {}, agent: {} },
    history: {}, revisions: {}, superseded: [], board: { day, counts: {} }, log: [], effects: []
  }
}

const open = r => ['handed', 'working', 'lost'].includes(r.state)
const key = (sid, id) => sid + '|' + id
function rebuildIndex(s) {
  s.index = { tool: {}, agent: {} }
  for (const r of Object.values(s.runs)) {
    if (r.toolUseId) s.index.tool[key(r.sid, r.toolUseId)] = r.id
    if (r.agentId) s.index.agent[key(r.sid, r.agentId)] = r.id
  }
}

function selectWatchJobs(s) {
  return Object.values(s.runs).filter(r => open(r) && r.codex?.watch).map(r => ({
    runId: r.id, resultPath: r.codex.resultPath, launchedAt: r.launchedAt, gone: r.codex.gone
  }))
}

function copyState(s) {
  // Tools, alerts, log lines, effects and history entries are immutable values.
  const sessions = { ...s.sessions }, runs = { ...s.runs }
  for (const id of Object.keys(sessions)) sessions[id] = { ...sessions[id] }
  for (const [id, r] of Object.entries(runs)) runs[id] = { ...r, codex: r.codex && { ...r.codex } }
  return {
    ...s, sessions, runs, revisions: { ...s.revisions }, next: { ...s.next }, history: { ...s.history },
    board: { day: s.day, counts: { ...s.board.counts } }, log: s.log.slice(), effects: s.effects.slice()
  }
}

function validEvent(e) {
  if (!e) return false
  if (e.t === 'tick' || e.t === 'ignored') return true
  if (e.t === 'codex.result') return validId(e.runId) && ['done','failed','missing'].includes(e.outcome)
  if (!validId(e.sid) || typeof e.project !== 'string' || (e.agent && !validId(e.agent.id))) return false
  if (e.toolUseId != null && !validId(e.toolUseId)) return false
  if (e.agentId != null && !validId(e.agentId)) return false
  switch (e.t) {
    case 'prompt': return typeof e.title === 'string'
    case 'session.end': return typeof e.reason === 'string'
    case 'turn.end': return Array.isArray(e.shells)
    case 'notify': return typeof e.alert === 'boolean' && typeof e.kind === 'string'
    case 'agent.start': case 'agent.stop': return !!e.agent && e.agent.id === e.agentId
    case 'agent.call': case 'codex.call': case 'tool':
      if (!['pre', 'post', 'fail'].includes(e.phase)) return false
      if (e.t === 'tool') return typeof e.tool?.name === 'string'
      return e.t === 'agent.call' ? !!actorOf(e.agentType) : ['astra', 'sol'].includes(e.job?.tier)
    default: return false
  }
}

function reduce(state, ev, now) {
  try {
    if (!validEvent(ev) || !Number.isFinite(now)) return state
    return transition(state, ev, now)
  } catch {
    return state
  }
}

function transition(state, e, now) {
  const day = dayKey(now)
  if (e.t === 'ignored' && day === state.day) return state
  const s = copyState(state)
  const runs = () => Object.values(s.runs)
  const inSession = () => runs().filter(r => r.sid === e.sid && open(r))
  let changed = day !== s.day
  if (changed) {
    s.day = day
    s.board = { day, counts: {} }
    s.log = []
  }

  function log(kind, target, text) {
    const { sid, project } = target
    s.log.unshift({ id: 'l' + s.next.log++, at: now, kind, actor: target.actor || 'kasey',
      sid, project, text: clean(text, C.MESSAGE_MAX) })
    if (s.log.length > C.LOG_MAX) s.log.pop()
  }

  function effect(t, fields, walk) {
    const id = s.next.effect++
    s.effects.push({ id, at: now, t, ...fields })
    if (s.effects.length > C.EFFECTS_MAX) s.effects.shift()
    if (walk) effect('footstep', { who: walk, cause: id })
  }

  function enter(r) {
    if (r.kind !== 'visitor' || r.slot !== null) return
    const used = new Set(runs().map(other => other.slot))
    r.slot = 0
    while (used.has(r.slot)) r.slot++
    effect('enter', { runId: r.id, slot: r.slot, label: r.label }, 'visitor')
  }

  function leave(r) {
    if (r.slot === null) return
    effect('leave', { runId: r.id, slot: r.slot, label: r.label }, 'visitor')
    r.slot = null
  }

  function drop(r, note = '') {
    if (open(r)) log('dropped', r, r.label + ' dropped ' + note)
    leave(r)
    delete s.runs[r.id]
    changed = true
  }

  function lost(r, note = '') {
    Object.assign(r, { state: 'lost', note, tool: null, alert: null })
    leave(r)
    log('lost', r, 'Lost track of ' + r.label)
    changed = true
  }

  function touch(r, keepAlert = false) {
    if (!keepAlert) r.alert = null
    const seen = new Set()
    while (r && !seen.has(r.id)) {
      seen.add(r.id)
      r.lastEventAt = now
      r = s.runs[r.parent]
    }
  }

  function activate(r) {
    if (r.state === 'working') return
    const first = r.state === 'handed'
    if (r.state === 'done') {
      r.round++
      Object.assign(r, { startedAt: now, toolCount: 0, tool: null, handback: null, entryId: null, countedDay: null, finishedAt: null })
    }
    r.state = 'working'
    r.note = ''
    enter(r)
    log(first ? 'start' : 'revived', r, r.label + (first ? ' started ' : ' resumed ') + r.title)
  }

  const session = e.sid && (s.sessions[e.sid] ??= {
    sid: e.sid, project: e.project, cwd: e.cwd, title: '', firstAt: now, lastAt: now,
    busy: false, ended: false, tool: null, alert: null
  })
  function create(identity, fields, parent = null) {
    const r = {
      id: 'r' + s.next.run++, ...identity, agentType: '', sid: e.sid, project: session.project,
      origin: 'orphan', from: parent?.actor || 'kasey', parent: parent?.id || null,
      toolUseId: null, title: identity.label, background: null, launchedAt: now,
      agentId: null, state: 'working', unconfirmed: false, round: 1, startedAt: now, lastEventAt: now,
      finishedAt: null, tool: null, toolCount: 0, alert: null, handback: null, entryId: null,
      countedDay: null, note: '', slot: null, codex: null, ...fields
    }
    s.runs[r.id] = r
    enter(r)
    if (r.origin === 'launch') {
      const data = { runId: r.id, from: r.from, to: r.actor }
      if (r.slot !== null) data.slot = r.slot
      effect('handoff', data, r.from === 'kasey' && 'kasey')
      log('handoff', r, r.from + ' handed "' + r.title + '" to ' + r.label)
    } else log('start', r, r.label + ' started ' + r.title)
    return r
  }

  function complete(r, output, rank, reason = '', finishedAt = now, meta) {
    const ok = !reason
    const entries = (s.history[r.actor] || []).slice()
    const text = clean(output, C.OUTPUT_MAX, { multiline: true })
    const report = { output: text, excerpt: clean(text, C.EXCERPT_MAX, { multiline: true }),
      truncated: text.endsWith('…') && Array.from(text).length === C.OUTPUT_MAX, rank }
    const counts = s.board.counts
    if (r.entryId) {
      const i = entries.findIndex(x => x.id === r.entryId)
      const old = entries[i]
      if (!ok) {
        if (r.countedDay === day) counts[r.actor] = Math.max(0, (counts[r.actor] || 0) - 1)
        r.countedDay = null
        if (old?.ok) entries[i] = { ...old, ok, reason }
      }
      if (old && text && rank > old.rank) entries[i] = { ...entries[i], ...report, output: i < C.FULL_OUTPUT_KEEP ? text : null }
      if (entries[i] !== old) s.history[r.actor] = entries
    } else {
      s.history[r.actor] = entries
      r.entryId = 'e' + s.next.entry++
      r.finishedAt = finishedAt
      const entry = {
        id: r.entryId, runId: r.id, round: r.round, actor: r.actor, label: r.label,
        sid: r.sid, project: r.project, title: r.title, startedAt: r.startedAt,
        finishedAt, day: dayKey(finishedAt), ok, reason, ...report
      }
      if (r.codex) entry.meta = meta || { threadId: '', touchedFiles: [] }
      entries.unshift(entry)
      if (entries.length > C.HISTORY_MAX) entries.pop()
      const older = entries[C.FULL_OUTPUT_KEEP]
      if (older) entries[C.FULL_OUTPUT_KEEP] = { ...older, output: null }
      if (ok && day === entry.day) {
        r.countedDay = day
        counts[r.actor] = (counts[r.actor] || 0) + 1
      }
      effect('done', { runId: r.id, actor: r.actor, label: r.label, ok, entryId: entry.id })
      log(ok ? 'done' : 'failed', r, r.label + (ok ? ' finished "' : ' failed "') + r.title + '"')
    }
    Object.assign(r, { state: ok ? 'done' : 'failed', tool: null, alert: null, unconfirmed: false })
    leave(r)
  }

  function resolveAgent() {
    if (!e.agent) return null
    const { id, type } = e.agent
    const known = s.runs[s.index.agent[key(e.sid, id)]]
    if (known) return known
    const identity = actorOf(type)
    if (!identity) return null
    const pending = inSession().filter(r => r.origin === 'launch' && !r.agentId && r.agentType === type)
      .sort((a, b) => a.launchedAt - b.launchedAt)[0]
    if (pending) {
      pending.agentId = id
      return pending
    }
    if (e.t === 'agent.stop' && identity.kind === 'visitor') return null
    return create(identity, { agentType: type, agentId: id })
  }

  function retitle(r, oldId = r.id) {
    if (s.history[r.actor]?.some(x => x.runId === oldId)) s.history[r.actor] = s.history[r.actor].map(entry =>
      entry.runId === oldId ? { ...entry, runId: r.id, title: r.title } : entry)
  }

  function bind(t, parent) {
    let g = e.agentId && s.runs[s.index.agent[key(e.sid, e.agentId)]]
    if (!t && !g) return create(actorOf(e.agentType), {
      agentType: e.agentType, agentId: e.agentId, toolUseId: e.toolUseId,
      title: e.title || actorOf(e.agentType).label, background: e.background
    }, parent)
    if (!t) {
      if (e.toolUseId) g.toolUseId = e.toolUseId
      if (!g.title) { g.title = e.title; retitle(g) }
      return g
    }
    // A post can identify the launch before the second agent starts.
    // Keep all activity (including children and completed rounds) on its run.
    const displaced = e.agentId && t.agentId && t.agentId !== e.agentId
    if (displaced && !g) {
      g = inSession().find(r => r.origin === 'launch' && !r.agentId && r.agentType === t.agentType)
        || create(actorOf(t.agentType), { agentType: t.agentType }, parent)
      g.agentId = e.agentId
    }
    if (!g || g === t) {
      if (e.agentId) t.agentId = e.agentId
      return t
    }
    if (g.origin === 'orphan' && !displaced) {
      leave(g)
      for (const k of ['agentId','state','tool','toolCount','alert','handback','lastEventAt','finishedAt','entryId','round','countedDay','startedAt','note']) {
        t[k] = g[k]
      }
      for (const child of runs()) if (child.parent === g.id) child.parent = t.id
      delete s.runs[g.id]
      retitle(t, g.id)
      if (!['handed','working'].includes(t.state)) leave(t)
      else enter(t)
      return t
    }
    // Agent activity stays on its run. Only the two launch records were misassigned.
    for (const k of ['origin','toolUseId','title','background','launchedAt','from','parent']) {
      const value = g[k]
      g[k] = t[k]
      t[k] = value
    }
    retitle(t)
    retitle(g)
    return g
  }

  function agentCall(t, parent) {
    if (e.phase === 'pre') {
      if (!t) create(actorOf(e.agentType), {
        origin: 'launch', state: 'handed', agentType: e.agentType, toolUseId: e.toolUseId,
        title: e.title, background: e.background
      }, parent)
      return
    }
    const r = bind(t, parent)
    if (r.state === 'failed') return
    touch(r)
    if (e.phase === 'fail') complete(r, e.error, 1, e.interrupt ? 'interrupted' : 'error')
    else if (e.status === 'completed') complete(r, e.output, 1)
    else if (e.status === 'async_launched' && open(r)) activate(r)
  }

  const noReport = 'Report not captured (result path unknown).'
  function codexCall(r, parent) {
    const pre = e.phase === 'pre'
    if (r && (pre || !open(r))) return
    if (!r) {
      const { label, resultPath, ...job } = e.job
      if (e.toolUseId && s.superseded.includes(key(e.sid, e.toolUseId))) return
      if (resultPath) {
        for (const old of runs()) {
          if (!open(old) || old.codex?.resultPath !== resultPath) continue
          if (!pre) return
          if (old.toolUseId) {
            s.superseded = [...s.superseded, key(old.sid, old.toolUseId)].slice(-C.MAX_RUNS)
          }
          drop(old, 'superseded')
        }
      }
      const suffix = (job.resume ? ' (resume)' : '') + (job.readOnly ? ' (read-only)' : '')
      const title = clean(job.promptName, C.LABEL_MAX - suffix.length) + suffix
      r = create({ actor: 'codex', kind: 'codex', label }, {
        origin: pre ? 'launch' : 'orphan', unconfirmed: pre, title: clean(title),
        toolUseId: e.toolUseId, background: e.background,
        launchedAt: pre ? now : now - (e.background ? 5000 : (e.durationMs ?? 600000)),
        codex: { ...job, resultPath, watch: resultPath !== null, gone: false, pendingError: '' }
      }, parent)
    }
    if (pre) return
    touch(r)
    r.unconfirmed = false
    if (e.phase === 'fail') {
      if (!r.codex.watch) return complete(r, e.error, 1, 'error')
      r.codex.pendingError = e.error
      r.codex.gone = true
      activate(r)
    } else if (!e.background) {
      if (r.codex.watch) r.codex.gone = true
      else complete(r, e.fallbackReport || noReport, 3)
    }
  }

  function result() {
    const r = s.runs[e.runId]
    if (!r?.codex || !open(r)) return
    changed = true
    touch(r)
    const meta = { threadId: e.threadId || '', touchedFiles: e.touchedFiles || [] }
    if (e.outcome === 'missing') complete(r, r.codex.pendingError || 'No result file was written.', 1, 'no result')
    else if (e.outcome === 'failed') {
      complete(r, e.report || 'Codex failed with status ' + e.status + ' and no report.', 3,
        e.why === 'invalid result' ? e.why : 'status ' + e.status, e.mtimeMs ?? now, meta)
    } else complete(r, e.report, 3, '', e.mtimeMs ?? now, meta)
  }

  function notify(r) {
    if (!e.agent && e.agentType) {
      const matches = inSession().filter(x => x.agentType === e.agentType)
      if (matches.length === 1) r = matches[0]
    }
    if (r && open(r)) touch(r, true)
    else r = null
    const target = r || session
    if (!e.alert) {
      if (target.alert?.kind === 'elicitation_dialog') target.alert = null
      return
    }
    if (target.alert?.kind !== e.kind) {
      effect('alert', { target: r?.actor || 'kasey', runId: r?.id || null, sid: e.sid, kind: e.kind })
      log('alert', target, e.message || e.kind)
    }
    target.alert = { kind: e.kind, message: e.message, at: now }
  }

  function hook() {
    if (!state.sessions[e.sid]) log('session', session, session.project + ' started')
    if (!session.cwd && e.cwd) {
      session.cwd = e.cwd
      session.project = e.project
      for (const r of inSession()) r.project = e.project
    }
    Object.assign(session, { lastAt: now, ended: false })
    if (e.t === 'session.end' || e.t === 'turn.end') {
      Object.assign(session, { ended: e.t === 'session.end', busy: false, alert: null, tool: null })
      if (session.ended) {
        log('session', session, session.project + ' ended')
        for (const r of inSession()) if (!r.codex && r.state !== 'lost') lost(r, 'session ended')
      } else {
        for (const shell of e.shells) {
          const matches = inSession().filter(r => r.codex && (shell.resultPath
            ? r.codex.resultPath === shell.resultPath
            : shell.fingerprint && r.codex.fingerprint === shell.fingerprint))
          if (matches.length !== 1) continue
          const r = matches[0]
          if (shell.state === 'running' && r.state === 'working') touch(r)
          if (shell.state === 'exited') {
            r.codex.gone = true
            if (!r.codex.watch) complete(r, noReport, 3)
          }
        }
      }
      return
    }
    if (e.t === 'prompt') {
      session.alert = null
      session.busy = true
      if (e.title) session.title = e.title
      return
    }
    // Empty-type stops are internal reports, even if the id was seen before.
    if (e.t === 'agent.stop' && !e.agentType) return
    const r = resolveAgent()
    if (e.agent && !r) return
    if (e.t === 'notify') return notify(r)
    if (e.t === 'agent.stop') {
      if (r.state !== 'failed') {
        touch(r)
        complete(r, r.handback || e.output, r.handback ? 3 : 2)
      }
      return
    }
    if (e.t === 'agent.start') {
      if (r.state !== 'failed') { touch(r); activate(r) }
      return
    }
    if (e.phase !== 'pre' && ['permission_prompt','elicitation_dialog'].includes(session.alert?.kind)) session.alert = null
    if (!r) {
      session.busy = true
      session.alert = null
    } else if (open(r)) {
      touch(r)
      activate(r)
    } else if (e.t === 'tool' || e.phase === 'pre') return

    if (e.t === 'tool') {
      const target = r || session
      if (e.phase === 'pre') {
        if (r && (!e.toolUseId || r.tool?.id !== e.toolUseId)) r.toolCount++
        target.tool = { id: e.toolUseId, ...e.tool, at: now }
        if (r && e.handback !== null) r.handback = e.handback
      } else if (target.tool?.id === e.toolUseId) target.tool = null
    } else {
      const t = e.toolUseId && s.runs[s.index.tool[key(e.sid, e.toolUseId)]]
      if (t && !!t.codex !== (e.t === 'codex.call')) return
      if (e.t === 'agent.call') agentCall(t, r)
      else codexCall(t, r)
    }
  }

  function tick() {
    const active = runs().filter(open)
    const parents = new Set(active.map(r => r.parent))
    for (const r of runs()) {
      const age = now - r.lastEventAt
      if (!open(r)) {
        if (now - r.finishedAt > C.DONE_LINGER_MS) drop(r)
      } else if (r.state === 'lost') {
        if (age > C.LOST_PRUNE_MS && (!r.codex?.watch || now - r.launchedAt > C.WATCH_MAX_MS)) drop(r)
      } else if (r.state === 'handed' || r.unconfirmed) {
        if ((r.unconfirmed ? now - r.launchedAt : age) > C.UNCONFIRMED_MS) drop(r)
      } else if (r.codex ? age > C.CODEX_LOST_MS : age > C.LOST_MS && !r.alert && !parents.has(r.id)) lost(r)
    }
    const activeSessions = new Set(runs().filter(open).map(r => r.sid))
    for (const x of Object.values(s.sessions)) {
      if (activeSessions.has(x.sid)) continue
      if (x.ended || now - x.lastAt > C.SESSION_PRUNE_MS) {
        delete s.sessions[x.sid]
        changed = true
      } else if (now - x.lastAt > C.SESSION_ACTIVE_MS && now - x.lastAt <= C.SESSION_ACTIVE_MS + C.TICK_MS) changed = true
    }
  }

  if (e.t === 'tick') tick()
  else if (e.t === 'codex.result') result()
  else if (e.t !== 'ignored') {
    s.eventCount++
    changed = true
    hook()
  }
  if (!changed) return state
  for (const actor of Object.keys(s.history)) {
    if (s.history[actor] !== state.history[actor]) s.revisions[actor] = s.seq + 1
  }
  enforceLimits(s, drop, log, state, e.sid)
  rebuildIndex(s)
  s.seq++
  return s
}

function enforceLimits(s, drop, log, previous, currentSid) {
  const active = new Set(Object.values(s.runs).filter(open).map(r => r.sid))
  const sessions = Object.values(s.sessions)
  const excess = sessions.length - C.MAX_SESSIONS
  if (excess > 0) {
    const busy = x => active.has(x.sid) || (x.busy && !x.ended)
    const candidates = sessions.filter(x => x.sid !== currentSid)
      .sort((a,b) => Number(busy(a)) - Number(busy(b)) || a.lastAt - b.lastAt)
    for (const x of candidates.slice(0, excess)) {
      for (const r of Object.values(s.runs)) if (r.sid === x.sid && open(r)) drop(r, 'session limit')
      log?.('dropped', x, x.project + ' session dropped at capacity')
      delete s.sessions[x.sid]
    }
  }
  // Removing a session may already have freed enough run slots.
  const runs = Object.values(s.runs)
  const order = { done: 0, failed: 0, lost: 1, handed: 2, working: 3 }
  const excessRuns = runs.length - C.MAX_RUNS
  if (excessRuns > 0) {
    const candidates = runs.filter(r => !previous || previous.runs[r.id])
      .sort((a,b) => order[a.state] - order[b.state] || a.startedAt - b.startedAt)
    for (const r of candidates.slice(0, excessRuns)) drop(r)
  }
}

module.exports = { initialState, reduce, selectWatchJobs, rebuildIndex, open, enforceLimits }
