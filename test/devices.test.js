const test = require('node:test')
const assert = require('node:assert/strict')
const { normalize } = require('../lib/normalize')
const { initialState, reduce, selectWatchJobs } = require('../lib/reducer')
const { snapshot, historyFor } = require('../lib/snapshot')
const { serialize, deserialize } = require('../lib/store')
const { LABEL_MAX } = require('../lib/constants')

const home = '/home/user'
function office() {
  let state = initialState(0), at = 0
  return {
    get state() { return state },
    apply(payload, device) {
      state = reduce(state, normalize({ session_id: 's', cwd: '/home/user/crew-cottage', ...payload }, { home, device }), ++at)
    },
    restart() { state = deserialize(serialize(state, at), at).state }
  }
}

test('a local event is normalized exactly as before, with or without the device option', () => {
  const payload = { hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/home/user/crew-cottage' }
  assert.deepEqual(normalize(payload, { home, device: undefined }), normalize(payload, { home }))
  assert.equal(normalize(payload, { home }).project, 'crew-cottage')
  // Only a name the hub would accept in the header is ever shown.
  for (const device of ['', 'two words', '../etc', '<b>', 'x'.repeat(25), 7, null, {}]) {
    assert.equal(normalize(payload, { home, device }).project, 'crew-cottage')
  }
})

test('the device name is part of the project label and survives a long project name', () => {
  const event = cwd => normalize({ hook_event_name: 'UserPromptSubmit', session_id: 's', cwd }, { home, device: 'laptop' })
  assert.equal(event('/home/user/crew-cottage').project, 'crew-cottage · laptop')
  assert.equal(event(undefined).project, 'unknown · laptop')
  const long = event('/work/' + 'p'.repeat(200)).project
  assert.equal(Array.from(long).length, LABEL_MAX)
  assert.match(long, /^p+… · laptop$/)
})

test('the label reaches sessions, runs, the board and the log, and survives a restart', () => {
  const cottage = office()
  cottage.apply({ hook_event_name: 'UserPromptSubmit', session_title: 'Ship it' }, 'laptop')
  cottage.apply({ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_use_id: 't',
    tool_input: { subagent_type: 'crew:writer', description: 'Write docs' } }, 'laptop')
  cottage.apply({ hook_event_name: 'SubagentStart', agent_id: 'a', agent_type: 'crew:writer' }, 'laptop')
  cottage.apply({ hook_event_name: 'UserPromptSubmit', session_id: 'hub', cwd: '/home/user/crew-cottage' })
  cottage.restart()
  let view = snapshot(cottage.state, 10)
  assert.deepEqual(view.kasey.sessions.map(x => x.project), ['crew-cottage · laptop', 'crew-cottage'])
  assert.equal(view.actors.find(x => x.key === 'writer').runs[0].project, 'crew-cottage · laptop')
  assert.ok(view.log.some(line => line.text === 'crew-cottage · laptop started'))
  cottage.apply({ hook_event_name: 'SubagentStop', agent_id: 'a', agent_type: 'crew:writer', last_assistant_message: 'done' }, 'laptop')
  view = snapshot(cottage.state, 10)
  assert.equal(view.board.rows.find(row => row.actor === 'writer').tasks[0].project, 'crew-cottage · laptop')
  assert.equal(historyFor(cottage.state, 'writer').entries[0].project, 'crew-cottage · laptop')
  // The snapshot's path filter leaves the label alone, and nothing path-like is added by it.
  assert.doesNotMatch(JSON.stringify(view), /\//)
})

test('a Codex job on another device is never looked for on the hub disk', () => {
  const command = 'codex.sh /home/user/s/job.md --tier astra'
  const call = (hook, extra = {}) => ({ hook_event_name: hook, tool_name: 'Bash', tool_use_id: 'bash',
    tool_input: { command, run_in_background: false }, ...extra })
  const local = normalize({ session_id: 's', ...call('PreToolUse') }, { home })
  const remote = normalize({ session_id: 's', ...call('PreToolUse') }, { home, device: 'laptop' })
  assert.equal(local.job.resultPath, '/home/user/s/job.result.json')
  assert.equal(remote.job.resultPath, null)
  assert.match(remote.job.fingerprint, /^[a-f0-9]{64}$/)

  // Foreground: finished by the tool's own post event, with the report the script printed.
  const cottage = office()
  cottage.apply(call('PreToolUse'), 'laptop')
  assert.deepEqual(selectWatchJobs(cottage.state), [])
  cottage.apply(call('PostToolUse', { tool_response: { stdout: 'noise\n--- Report (thread 1)\nAll good\n' } }), 'laptop')
  const entry = historyFor(cottage.state, 'codex').entries[0]
  assert.equal(entry.ok, true)
  assert.equal(entry.output, 'All good')
  assert.equal(entry.project, 'crew-cottage · laptop')
})

test('a background Codex job on another device ends when its shell is reported as exited', () => {
  const command = 'codex.sh /home/user/s/job.md --tier sol'
  const input = { command, run_in_background: true }
  const cottage = office()
  // The hub has its own job at the very same path. The laptop's job must not replace or finish it.
  cottage.apply({ session_id: 'hub', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'h', tool_input: input })
  cottage.apply({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'l', tool_input: input }, 'laptop')
  cottage.apply({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'l', tool_input: input }, 'laptop')
  assert.deepEqual(selectWatchJobs(cottage.state).map(job => job.resultPath), ['/home/user/s/job.result.json'])
  const open = () => snapshot(cottage.state, 10).actors.find(x => x.key === 'codex').runs.map(r => r.project)
  assert.deepEqual(open(), ['crew-cottage', 'crew-cottage · laptop'])
  cottage.restart()
  cottage.apply({ hook_event_name: 'Stop', background_tasks: [{ type: 'shell', command, status: 'running' }] }, 'laptop')
  assert.deepEqual(open(), ['crew-cottage', 'crew-cottage · laptop'])
  cottage.apply({ hook_event_name: 'Stop', background_tasks: [{ type: 'shell', command, status: 'completed' }] }, 'laptop')
  assert.deepEqual(open(), ['crew-cottage'])
  const entry = historyFor(cottage.state, 'codex').entries[0]
  assert.equal(entry.ok, true)
  assert.match(entry.output, /Report not captured/)
})
