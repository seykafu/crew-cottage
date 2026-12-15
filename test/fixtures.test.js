const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { replay, T0 } = require('./helpers/replay')

function scenario(name, verify) {
  test(name, async () => {
    const { state: s, snapshots: views, effects } = await replay(name)
    const actor = (index, key = 'writer') => views.at(index).actors.find(x => x.key === key)
    const done = effects.filter(e => e.t === 'done')
    const codex = i => actor(i, 'codex')
    await verify({ s, views, effects, actor, done, codex, entry: s.history.codex?.[0] })
  })
}
scenario('handoff-foreground', ({ s, actor, done, effects }) => {
  assert.equal(actor(1).status, 'handed')
  assert.deepEqual(effects.map(x => x.t), ['handoff','footstep','done'])
  assert.equal(actor(2).status, 'working')
  assert.deepEqual(actor(3).bubble, { tool: 'Read', detail: 'notes.md', text: '' })
  assert.equal(actor(4).bubble.tool, null)
  assert.equal(done.length, 1)
  assert.equal(s.history.writer[0].output, 'report')
  assert.equal(actor(-1).today, 1)
})
scenario('handoff-background', ({ views, actor, done }) => {
  assert.equal(actor(5).status, 'working')
  assert.equal(views[5].kasey.status, 'idle')
  assert.equal(done[0].at, views[6].now)
})
scenario('handback', ({ s }) => assert.equal(s.history.writer[0].output, 'handback'))
scenario('completed-first', ({ actor, done }) => {
  assert.equal(actor(1).latest.excerpt, 'content')
  assert.equal(actor(2).latest.excerpt, 'report')
  assert.equal(actor(2).today, 1)
  assert.equal(done.length, 1)
})
scenario('async-after-stop', ({ s }) => {
  assert.equal(s.runs.r1.state, 'done')
  assert.equal(s.index.agent['s|a'], s.index.tool['s|t'])
})
scenario('late-tool', ({ actor, s }) => {
  assert.equal(actor(-1).bubble, null)
  assert.equal(s.runs.r1.state, 'done')
})
scenario('parallel-same-type', ({ actor, s, done }) => {
  assert.equal(actor(3,'researcher').count, 2)
  assert.equal(s.runs.r1.title, 'second')
  assert.equal(s.runs.r1.toolUseId, 'tu2')
  assert.equal(s.runs.r2.title, 'first')
  assert.equal(done.length, 2)
  assert.equal(actor(-1,'researcher').today, 2)
})
scenario('duplicates', async ({ s, effects }) => {
  const original = await replay('handoff-foreground')
  assert.deepEqual(s.history, original.state.history)
  assert.deepEqual(s.board, original.state.board)
  assert.deepEqual(effects, original.effects)
})
scenario('two-sessions', ({ views }) => {
  assert.deepEqual(views[1].kasey.sessions.map(x => x.project), ['p','q'])
  assert.deepEqual(views[1].actors.flatMap(x => x.runs.map(r => r.project)), ['q','p'])
  assert.deepEqual(views[2].kasey.sessions.map(x => x.project), ['q'])
})
scenario('codex-background', ({ codex, done, entry }) => {
  assert.equal(codex(3).status, 'working')
  assert.equal(codex(3).label, 'Astra')
  assert.equal(entry.output, 'success')
  assert.equal(entry.meta.threadId, 'thread')
  assert.deepEqual(entry.meta.touchedFiles, ['src/x.js'])
  assert.equal(done.length, 1)
})
scenario('codex-stale-result', ({ codex }) => {
  assert.equal(codex(4).status, 'working')
  assert.equal(codex(-1).today, 1)
})
scenario('codex-sol-task-sh', ({ codex, s }) => {
  assert.equal(codex(0).label, 'Sol')
  assert.equal(s.runs.r1.codex.resultPath, '/home/user/p/spec.result.json')
})
scenario('codex-failed-status', ({ entry, done, codex }) => {
  assert.equal(entry.reason, 'status 1')
  assert.equal(entry.ok, false)
  assert.equal(done[0].ok, false)
  assert.equal(codex(-1).today, 0)
})
scenario('codex-foreground-fail', ({ entry }) => {
  assert.equal(entry.reason, 'no result')
  assert.equal(entry.output, 'oops')
})
scenario('codex-invalid-json', ({ entry, codex }) => {
  assert.equal(codex(3).status, 'working')
  assert.equal(entry.reason, 'invalid result')
})
scenario('codex-resume', ({ codex, s }) => {
  assert.match(codex(5).runs[0].title, /\(resume\)$/)
  assert.equal(s.history.codex.length, 2)
})
scenario('codex-superseded', ({ codex, s }) => {
  assert.equal(codex(-1).count, 1)
  assert.ok(s.log.some(x => x.kind === 'dropped'))
})
scenario('codex-unresolvable', ({ entry, s }) => {
  assert.equal(s.runs.r1.codex.watch, false)
  assert.equal(entry.output, 'fallback')
})
scenario('codex-shell-exited', ({ codex, entry }) => {
  assert.equal(codex(3).runs[0].lastEventAt, T0 + 300)
  assert.equal(entry.reason, 'no result')
})
scenario('codex-outlives-server', ({ entry }) => assert.equal(entry.finishedAt, T0 + 300))
scenario('codex-lost', ({ codex }) => {
  assert.equal(codex(2).status, 'working')
  assert.equal(codex(3).status, 'lost')
  assert.equal(codex(-1).today, 1)
})
scenario('notifications', ({ views, actor, effects }) => {
  assert.deepEqual(views.map(v => v.kasey.status === 'alert'), [true,true,false,false,false,true,false,true,false,false])
  assert.equal(actor(3).alert.kind, 'agent_needs_input')
  assert.equal(actor(4).alert, null)
  assert.equal(effects.filter(e => e.t === 'alert').length, 4)
  assert.equal(views[8].seq, views[9].seq)
})
scenario('visitors', ({ views, effects, s }) => {
  assert.deepEqual(effects.filter(x => x.t !== 'footstep').slice(0,4).map(x => x.t), ['enter','handoff','done','leave'])
  assert.equal(views[0].visitors[0].slot, 0)
  assert.deepEqual(views[3].visitors, [])
  assert.equal(s.history.visitor[1].label, 'Explore')
  for (const i of [5,7]) assert.deepEqual(views[i].visitors.map(x => x.slot), [0,1])
})
scenario('internal-agents', ({ s, effects }) => {
  assert.deepEqual(s.runs, {})
  assert.deepEqual(effects, [])
  assert.equal(s.sessions.s.lastAt, T0 + 300)
})
scenario('orphan', ({ s, effects, actor }) => {
  assert.equal(actor(0,'builder').status, 'working')
  assert.equal(s.board.counts.builder, 1)
  assert.deepEqual(effects.map(x => x.t), ['done'])
})
scenario('lost-revive', ({ actor }) => {
  assert.equal(actor(1).bubble.text, 'lost track')
  assert.equal(actor(2).status, 'working')
  assert.equal(actor(3).status, 'lost')
  assert.equal(actor(4).today, 1)
})
scenario('lost-exemptions', ({ actor }) => {
  for (const key of ['writer','builder']) assert.equal(actor(-1,key).status, 'working')
})
scenario('unconfirmed', ({ s }) => {
  assert.deepEqual(s.runs, {})
  assert.deepEqual(s.history, {})
})
scenario('session-end', ({ views, codex, actor }) => {
  assert.equal(actor(3).runs[0].note, 'session ended')
  assert.equal(actor(3).status, 'lost')
  assert.equal(codex(3).status, 'working')
  assert.equal(views[3].kasey.sessions.length, 1)
  assert.equal(actor(4).today, 1)
})
scenario('resume-subagent', ({ s, effects }) => {
  assert.deepEqual(s.history.writer.map(x => x.round), [2,1])
  assert.equal(effects.filter(x => x.t === 'handoff').length, 1)
  assert.equal(s.board.counts.writer, 2)
})
scenario('agent-failure', ({ s, actor }) => {
  assert.equal(s.history.writer[1].reason, 'interrupted')
  assert.equal(actor(4).today, 1)
  assert.equal(actor(5).today, 0)
  assert.equal(s.history.writer[0].ok, false)
})
scenario('nested', ({ effects, s }) => {
  assert.equal(s.runs.r2.from, 'builder')
  assert.equal(effects.at(-1).t, 'handoff')
  assert.ok(!effects.some(x => x.who === 'kasey'))
})
scenario('day-rollover', ({ views, s }) => {
  assert.deepEqual(views.map(x => x.board.total), [1,0,1])
  assert.deepEqual(views[1].log, [])
  assert.deepEqual(s.history.writer.map(x => x.day), ['2026-01-16','2026-01-15'])
})
scenario('restart', ({ views, done }) => {
  assert.deepEqual(views[2].effects, [])
  assert.ok(views[3].seq > views[1].seq)
  assert.ok(done[0].id > views[1].effects.at(-1).id)
})
scenario('malformed', ({ s }) => {
  assert.deepEqual(Object.keys(s.sessions), ['s'])
  assert.equal(s.sessions.s.title.length, 80)
  assert.deepEqual(s.runs, {})
})
scenario('caps', ({ s, views }) => {
  assert.equal(s.history.builder.length, 50)
  s.history.builder.forEach((e,i) => {
    assert.equal(e.truncated, true)
    assert.equal(e.excerpt.length, 400)
    if (i < 5) assert.equal(e.output.length, 20000)
    else assert.equal(e.output, null)
  })
  assert.equal(s.log.length, 500)
  assert.equal(views.at(-1).log.length, 100)
  assert.equal(s.board.counts.builder, 60)
})

const dir = path.join(__dirname, 'fixtures/recorded')
if (fs.existsSync(dir)) for (const file of fs.readdirSync(dir)) {
  if (file.endsWith('.jsonl')) test(file, async () => { await replay('recorded/' + file.slice(0, -6)) })
}
