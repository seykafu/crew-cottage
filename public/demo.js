// Scripted snapshots for `?demo=1`: previews, screenshots and client tests without a server.
// Pure: `build(base)` returns every frame up front; the page plays them on timers.
;(function (root, factory) {
  const api = factory()
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.CrewDemo = api
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict'

  const crew = [
    ['builder', 'Builder'], ['writer', 'Writer'], ['researcher', 'Researcher'],
    ['deep-researcher', 'Deep Researcher'], ['artist', 'Artist'], ['composer', 'Composer'], ['codex', 'Codex']
  ]
  const DURATION_MS = 64000

  // base: the wall-clock time of the first frame. Returns { frames, duration }, where each
  // frame is { at: ms after base, snapshot, history: { actor: entries }, cues }. `cues` are
  // effects for the room alone, which no server sends: the page plays them with the frame.
  function build(base) {
    const frames = []
    const sessions = [], runs = [], log = [], effects = []
    const history = {}, counts = {}
    const next = { run: 1, effect: 1, log: 1, entry: 1 }
    let now = base, seq = 0, eventCount = 0

    const effect = fields => {
      const e = Object.assign({ id: next.effect++, at: now }, fields)
      effects.push(e)
      return e
    }
    const say = (kind, actor, run, text) => log.unshift({
      id: 'l' + next.log++, at: now, kind, actor, sid: run ? run.sid : 's1', project: run ? run.project : '', text
    })
    const session = sid => sessions.find(s => s.sid === sid)
    const open = run => ['handed', 'working', 'lost'].includes(run.state)

    function prompt(sid, project) {
      let s = session(sid)
      if (!s) {
        s = { sid, project, title: '', status: 'busy', tool: null, alert: null }
        sessions.push(s)
        say('session', 'kasey', s, 'Session opened in ' + project)
      }
      s.status = 'busy'
    }

    // `from` is who hands the work over: Kasey, or a crew member passing part of its own run on.
    function handoff(actor, label, title, sid, from = 'kasey') {
      const run = {
        id: 'r' + next.run++, kind: actor === 'visitor' ? 'visitor' : actor === 'codex' ? 'codex' : 'agent',
        actor, label, title, sid, project: session(sid).project, state: actor === 'codex' ? 'working' : 'handed',
        round: 1, startedAt: now, lastEventAt: now, tool: null, toolCount: 0, alert: null, note: '', slot: null
      }
      if (actor === 'visitor') {
        const taken = runs.filter(r => r.kind === 'visitor' && open(r)).map(r => r.slot)
        run.slot = [0, 1, 2, 3, 4, 5].find(slot => !taken.includes(slot))
        const entered = effect({ t: 'enter', runId: run.id, slot: run.slot, label })
        effect({ t: 'footstep', who: 'visitor', cause: entered.id })
        say('visitor', actor, run, label + ' dropped in')
      }
      runs.push(run)
      const handed = effect({ t: 'handoff', runId: run.id, from, to: actor, slot: run.slot })
      if (from === 'kasey') effect({ t: 'footstep', who: 'kasey', cause: handed.id })
      say('handoff', actor, run, (from === 'kasey' ? 'Kasey' : from) + ' handed "' + title + '" to ' + label)
      return run
    }

    function tool(run, name, detail) {
      if (run.state === 'handed') say('start', run.actor, run, run.label + ' started "' + run.title + '"')
      run.state = 'working'
      run.tool = name ? { name, short: name, detail: detail || '' } : null
      if (name) run.toolCount++
      run.lastEventAt = now
    }

    function finish(run, ok, output, reason) {
      const wasVisitor = run.kind === 'visitor' && open(run)
      run.state = ok ? 'done' : 'failed'
      run.tool = null
      const entry = {
        id: 'e' + next.entry++, runId: run.id, round: 1, actor: run.actor, label: run.label, sid: run.sid,
        project: run.project, title: run.title, startedAt: run.startedAt, finishedAt: now, day: 'demo',
        ok, reason: ok ? '' : reason || 'error', output, excerpt: output.slice(0, 400), truncated: false, rank: 2,
        meta: run.kind === 'codex' ? { threadId: 'thread-demo', touchedFiles: ['lib/reducer.js', 'test/reducer.test.js'] }
                                   : { threadId: '', touchedFiles: [] }
      }
      history[run.actor] = [entry].concat(history[run.actor] || [])
      if (ok) counts[run.actor] = (counts[run.actor] || 0) + 1
      effect({ t: 'done', runId: run.id, actor: run.actor, label: run.label, ok, entryId: entry.id })
      if (wasVisitor) {
        const left = effect({ t: 'leave', runId: run.id, slot: run.slot, label: run.label })
        effect({ t: 'footstep', who: 'visitor', cause: left.id })
      }
      say(ok ? 'done' : 'failed', run.actor, run, run.label + (ok ? ' finished "' : ' failed "') + run.title + '"')
    }

    function lose(run) {
      run.state = 'lost'
      run.tool = null
      say('lost', run.actor, run, 'Lost track of ' + run.label + ' on "' + run.title + '"')
    }

    function alertKasey(sid, message) {
      session(sid).alert = { kind: 'permission_prompt', message, at: now }
      effect({ t: 'alert', target: 'kasey', runId: null, sid, kind: 'permission_prompt' })
      say('alert', 'kasey', session(sid), 'Kasey is asked: ' + message)
    }

    const brief = run => ({
      id: run.id, sid: run.sid, project: run.project, label: run.label, title: run.title, state: run.state,
      round: run.round, startedAt: run.startedAt, lastEventAt: run.lastEventAt,
      tool: run.tool, toolCount: run.toolCount, alert: run.alert, note: run.note
    })
    const task = entry => ({
      id: entry.id, title: entry.title, label: entry.label, project: entry.project, at: entry.finishedAt,
      ok: entry.ok, durationMs: entry.finishedAt - entry.startedAt
    })

    function snapshot() {
      const actors = crew.map(([key, label]) => {
        const mine = runs.filter(r => r.actor === key && open(r))
        const status = ['working', 'handed', 'lost'].find(state => mine.some(r => r.state === state)) || 'idle'
        const newest = mine.slice().sort((a, b) => b.lastEventAt - a.lastEventAt)[0]
        const latest = (history[key] || [])[0]
        return {
          key,
          label: key === 'codex' && mine.length ? Array.from(new Set(mine.map(r => r.label))).join(' + ') : label,
          status, count: mine.length, alert: null,
          bubble: !newest ? null : status === 'lost' ? { tool: null, detail: '', text: 'lost track' }
            : { tool: newest.tool ? newest.tool.short : null, detail: newest.tool ? newest.tool.detail : '', text: '' },
          runs: mine.map(brief),
          today: counts[key] || 0,
          latest: latest ? { id: latest.id, title: latest.title, at: latest.finishedAt, ok: latest.ok, excerpt: latest.excerpt } : null
        }
      })
      const rows = crew.concat([['visitor', 'Visitors']]).map(([key, label]) => ({
        actor: key, label, count: counts[key] || 0, tasks: (history[key] || []).map(task)
      }))
      return {
        version: 1, epoch: base, seq: ++seq, now, day: 'demo', eventCount,
        kasey: {
          status: sessions.some(s => s.alert) ? 'alert' : sessions.some(s => s.status === 'busy') ? 'working' : 'idle',
          sessions: sessions.map(s => ({
            sid: s.sid, project: s.project, title: s.title, status: s.status, tool: s.tool,
            openRuns: runs.filter(r => r.sid === s.sid && open(r)).length, alert: s.alert
          }))
        },
        actors,
        visitors: runs.filter(r => r.kind === 'visitor' && (r.state === 'handed' || r.state === 'working'))
          .sort((a, b) => a.slot - b.slot)
          .map(r => ({ runId: r.id, slot: r.slot, label: r.label, project: r.project, title: r.title,
                       state: r.state, tool: r.tool, alert: r.alert })),
        board: { day: 'demo', total: rows.reduce((sum, row) => sum + row.count, 0), rows },
        log: log.slice(0, 100),
        effects: effects.slice(-50)
      }
    }

    function at(seconds, change, cues = []) {
      now = base + seconds * 1000
      eventCount++
      change()
      // Each frame is its own copy, so a player cannot see later changes early.
      frames.push(JSON.parse(JSON.stringify({ at: seconds * 1000, snapshot: snapshot(), history, cues })))
    }

    // Everyone starts at the meeting table. The script then shows, in order: a handoff across
    // the table and the walk to a desk; a second agent in parallel; Kasey leaving through the
    // gate to visit a desk; a finish, the hop and the walk back; a visitor met at the gate;
    // an alert; a lost run and a failure.
    //
    // It also shows each way of working at a desk: a tool in flight (most of the time), thinking
    // between two tools (the writer at 10 s, the researcher at 36 s) and waiting on a run handed
    // on to someone else (the researcher from 27 s, while the deep researcher reads for it).
    // Whoever stays at the table meanwhile plays the idle gags that fall in the loop.
    //
    // The pets have their part. Oreo follows Kasey out through the gate to the researcher's desk
    // at 12 s and home again (that needs no cue: he goes whenever Kasey does). Khione keeps her
    // own hours, a stroll every five minutes or so, which a loop of one minute would never show:
    // so at 24 s the script sends her out, and she settles on the desk of whoever has worked
    // longest (the researcher), naps there and is back in her bed before the loop ends.
    let writer, first, second, deep, astra, sol, temp
    at(0, () => prompt('s1', 'crew-cottage'))
    at(2, () => { session('s1').tool = { name: 'Read', short: 'Read', detail: 'DESIGN.md' } })
    at(3, () => {
      session('s1').tool = null
      writer = handoff('writer', 'Writer', 'Draft the README', 's1')
    })
    at(6, () => tool(writer, 'Read', 'README.md'))
    at(8, () => tool(writer, 'Edit', 'README.md'))
    at(9, () => { first = handoff('researcher', 'Researcher', 'Compare SSE reconnect options', 's1') })
    at(10, () => tool(writer, null))
    // The researcher is at the desk by now, so Kasey takes the second paper there himself.
    at(12, () => {
      tool(writer, 'Write', 'CHANGELOG.md')
      second = handoff('researcher', 'Researcher', 'Check Node 18 test runner flags', 's1')
    })
    at(15, () => tool(first, 'WebSearch', 'EventSource retry'))
    at(17, () => { astra = handoff('codex', 'Astra', 'reducer-state-machine', 's1') })
    at(20, () => tool(second, 'WebFetch', 'nodejs.org'))
    at(22, () => finish(writer, true,
      'README updated.\n\n- Added a "Run it" section with the port and the demo link\n' +
      '- Documented `npm run hooks` and `npm run unhooks`\n- Linked docs/DESIGN.md\n\nNothing else changed.'))
    at(24, () => prompt('s2', 'garden-notes'), [{ t: 'stroll', who: 'cat', stay: 20000 }])
    at(25, () => { sol = handoff('codex', 'Sol', 'fixture-redactor', 's2') })
    // The researcher passes some reading on and waits for it, with no tool of its own in flight.
    at(27, () => {
      tool(first, null)
      tool(second, null)
      deep = handoff('deep-researcher', 'Deep Researcher', 'Read the EventSource spec', 's1', 'researcher')
    })
    at(29, () => tool(deep, 'WebFetch', 'html.spec.whatwg.org'))
    at(31, () => { temp = handoff('visitor', 'Explore', 'Find every drawSprite call', 's1') })
    at(36, () => finish(deep, true, 'The spec leaves the reconnection time to the server: `retry:` sets it, in milliseconds.'))
    at(38, () => tool(temp, 'Grep', 'drawSprite'))
    at(40, () => alertKasey('s1', 'Claude needs your permission to use Bash'))
    at(42, () => tool(first, 'Read', 'notes.md'))
    at(44, () => { session('s1').alert = null })
    at(45, () => finish(astra, true,
      'Implemented reduce() for agent, visitor and Codex runs.\n\nTests: 41 passed, 0 failed.\n' +
      'Open question: should a lost run keep its hot-desk slot?'))
    at(48, () => finish(temp, true, 'drawSprite is called from render() and showRoster() in public/game.js.'))
    at(51, () => finish(first, true,
      'EventSource reconnects on its own after about 3 s. Send `retry:` to tune it and an id per event ' +
      'only if replay is needed; the snapshot design does not need it.'))
    at(53, () => lose(second))
    at(55, () => finish(sol, false, 'Codex failed with status 1 and no report.', 'status 1'))
    at(58, () => { session('s1').status = 'idle' })
    return { frames, duration: DURATION_MS }
  }

  return { build, DURATION_MS }
})
