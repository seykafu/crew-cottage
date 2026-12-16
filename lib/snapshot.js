const roster = require('./roster')
const { SESSION_ACTIVE_MS } = require('./constants')
const { open } = require('./reducer')

const actors = roster.filter(m => m.id !== 'kasey')
const boardActors = [...actors, { id: 'visitor', label: 'Visitors' }]

function historyFor(state, actor) {
  const entries = boardActors.some(m => m.id === actor) ? state.history[actor] || [] : []
  return { actor, entries }
}

// Free-form tool details, reports and even labels may contain local paths.
function display(value) {
  if (typeof value === 'string') {
    return value.replace(/(?:~|\.{1,2}|[a-zA-Z]:)?[\\/][^\s"'<>]+/g, '[path]')
  }
  if (Array.isArray(value)) return value.map(display)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, display(v)]))
}

// `at` is when the call started: the page says how long a tool has been running.
const toolOf = tool => tool && ({ name: tool.name, short: tool.short, detail: tool.detail, at: tool.at })
function runView(r) {
  const { id, sid, project, label, title, state, round, startedAt, lastEventAt, toolCount, alert, note } = r
  return { id, sid, project, label, title, state, round, startedAt, lastEventAt, tool: toolOf(r.tool), toolCount, alert, note }
}

function actorView(s, member, runs) {
  const key = member.id
  const label = key === 'codex' && runs.length ? [...new Set(runs.map(r => r.label))].join(' + ') : member.label
  const status = ['working', 'handed', 'lost'].find(status => runs.some(r => r.state === status)) || 'idle'
  const alert = runs.map(r => r.alert).filter(Boolean).sort((a,b) => b.at - a.at)[0] || null
  const current = runs.reduce((prev, r) => !prev || r.lastEventAt >= prev.lastEventAt ? r : prev, null)
  let bubble = null
  if (current) {
    const tool = status === 'lost' ? null : current.tool
    bubble = { tool: tool?.short ?? null, detail: tool?.detail ?? '',
      text: tool ? '' : status === 'lost' ? 'lost track' : status === 'working' ? 'thinking' : current.title }
  }
  const entry = s.history[key]?.[0]
  const latest = entry ? { id: entry.id, title: entry.title, at: entry.finishedAt, ok: entry.ok, excerpt: entry.excerpt } : null
  return { key, rev: s.revisions[key] || 0, label, status, count: runs.length, alert, bubble, runs: runs.map(runView), today: s.board.counts[key] || 0, latest }
}

function snapshot(s, now) {
  const runs = Object.values(s.runs).filter(open).sort((a,b) => a.startedAt - b.startedAt)
  const sessions = []
  for (const x of Object.values(s.sessions).sort((a,b) => a.firstAt - b.firstAt)) {
    const own = runs.filter(r => r.sid === x.sid)
    if (x.ended ? !own.some(r => r.codex) : !own.length && now - x.lastAt > SESSION_ACTIVE_MS) continue
    sessions.push({ sid: x.sid, project: x.project, title: x.title, status: x.busy ? 'busy' : 'idle',
      tool: toolOf(x.tool), openRuns: own.length, alert: x.alert, lastAt: x.lastAt })
  }
  const status = sessions.some(x => x.alert) ? 'alert' : sessions.some(x => x.status === 'busy') ? 'working' : 'idle'
  const visitors = runs.filter(r => r.kind === 'visitor' && r.state !== 'lost').sort((a,b) => a.slot - b.slot)
    .map(r => ({ runId: r.id, slot: r.slot, label: r.label, project: r.project, title: r.title,
      state: r.state, lastEventAt: r.lastEventAt, tool: toolOf(r.tool), alert: r.alert }))
  const rows = boardActors.map(({ id: actor, label }) => ({
    actor, label, count: s.board.counts[actor] || 0,
    tasks: (s.history[actor] || []).filter(x => x.day === s.day).map(x => ({
      id: x.id, title: x.title, label: x.label, project: x.project, at: x.finishedAt, ok: x.ok,
      durationMs: Math.max(0, x.finishedAt - x.startedAt)
    }))
  }))
  return display({
    version: 1, epoch: s.epoch, seq: s.seq, now, day: s.day, eventCount: s.eventCount,
    kasey: { status, sessions }, actors: actors.map(m => actorView(s, m, runs.filter(r => r.actor === m.id))),
    visitors, visitorRev: s.revisions.visitor || 0, board: { day: s.day, total: rows.reduce((n,r) => n + r.count, 0), rows },
    log: s.log.slice(0, 100), effects: s.effects
  })
}

module.exports = { snapshot, historyFor }
