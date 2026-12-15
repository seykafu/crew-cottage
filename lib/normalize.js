const path = require('node:path').posix
const { createHash } = require('node:crypto')
const roster = require('./roster')
const { ID_RE, DEVICE_RE, LABEL_MAX, DETAIL_MAX, MESSAGE_MAX, OUTPUT_MAX } = require('./constants')

function validId(value) {
  return typeof value === 'string' && ID_RE.test(value) && !Object.hasOwn(Object.prototype, value)
}
const id = value => validId(value) ? value : null
const string = value => typeof value === 'string' ? value : ''
function clean(value, max = LABEL_MAX, { multiline = false } = {}) {
  let text = string(value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
  if (!multiline) text = text.replace(/\s+/g, ' ').trim()
  if (max <= 0) return ''
  if (text.length <= max) return text
  const points = Array.from(text.slice(0, max * 2 + 1))
  return points.length > max ? points.slice(0, max - 1).join('') + '…' : text
}
const output = value => clean(value, OUTPUT_MAX, { multiline: true })

function textOf(value) {
  if (Array.isArray(value)) return value.map(x => x?.text).filter(x => typeof x === 'string').join('\n')
  return typeof value === 'string' ? value : string(value?.text)
}

function actorOf(type) {
  const label = clean(type)
  if (!label) return null
  const member = roster.find(m => !['kasey', 'codex'].includes(m.id) && label === 'crew:' + m.id)
  return member ? { actor: member.id, kind: 'agent', label: member.label }
    : { actor: 'visitor', kind: 'visitor', label }
}

function tokenize(command) {
  const source = Buffer.from(string(command).slice(0, 8192)).subarray(0, 8192).toString()
  const commands = []
  let words = [], word = '', quote = '', started = false
  function finishWord() {
    if (started) words.push(word)
    started = false
    word = ''
  }
  function finishCommand() {
    finishWord()
    if (words.length) commands.push(words)
    words = []
  }
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === quote) quote = ''
      else if (quote === '"' && c === '\\' && ['"', '\\'].includes(source[i + 1])) word += source[++i]
      else word += c
    } else if ('&;|<>\n'.includes(c)) {
      if ('<>'.includes(c) && /^\d+$/.test(word)) started = false
      finishCommand()
      if (source.startsWith('>&1', i)) i += 2
    } else if (/\s/.test(c)) finishWord()
    else {
      started = true
      if (c === '"' || c === "'") quote = c
      else if (c === '\\' && i + 1 < source.length) word += source[++i]
      else word += c
    }
  }
  finishCommand()
  return commands
}

// Keep the original positional and --cwd only for reconstructing redacted commands.
function commandParts(command, cwd, home) {
  for (const words of tokenize(command)) {
    let i = 0
    const assignments = () => {
      while (/^[A-Za-z_]\w*=/.test(words[i])) i++
    }
    assignments()
    if (words[i] === 'cd') {
      const args = words.slice(i + 1)
      if (args[0] === '--') args.shift()
      const dir = args[0] ?? '~'
      if (args.length > 1 || !dir || dir.startsWith('-') || /[$\x60*?{}\[\]]/.test(dir)) cwd = null
      else if (dir === '~' || dir.startsWith('~/')) cwd = path.isAbsolute(string(home)) ? path.resolve(home, '.' + dir.slice(1)) : null
      else if (dir.startsWith('~')) cwd = null
      else cwd = path.isAbsolute(dir) || path.isAbsolute(string(cwd)) ? path.resolve(string(cwd), dir) : null
      continue
    }
    if (['env', 'sh', 'bash'].includes(path.basename(words[i] || ''))) i++
    assignments()
    const file = path.basename(words[i++] || '')
    if (!['codex.sh', 'task.sh'].includes(file)) continue
    const flags = new Map()
    let prompt
    for (; i < words.length; i++) {
      const arg = words[i]
      if (['--tier', '--model', '--cwd', '--effort'].includes(arg)) flags.set(arg, words[++i])
      else if (arg === '--resume' || arg === '--read-only') flags.set(arg, true)
      else if (!arg.startsWith('-')) prompt ??= arg
    }
    if (!prompt || (file === 'task.sh' && (!flags.get('--cwd') || !prompt.endsWith('.md')))) continue
    const model = flags.get('--model')?.match(/sol|astra/i)?.[0].toLowerCase()
    const tier = model || (file === 'codex.sh' && flags.get('--tier') === 'sol' ? 'sol' : 'astra')
    let resultPath = null
    let resolved = prompt
    if (prompt.startsWith('~/')) resolved = path.isAbsolute(string(home)) ? path.join(home, prompt.slice(2)) : ''
    if (resolved && !/[$\x60]/.test(prompt) && (path.isAbsolute(resolved) || path.isAbsolute(string(cwd)))) {
      resultPath = path.resolve(string(cwd), resolved).replace(/\.md$/, '') + '.result.json'
    }
    const job = {
      script: file.slice(0, -3), tier, label: tier === 'sol' ? 'Sol' : 'Astra',
      resume: flags.has('--resume'), readOnly: flags.has('--read-only'),
      promptName: clean(path.basename(prompt, '.md')), resultPath
    }
    if (!resultPath) job.fingerprint = createHash('sha256').update(command.trim()).digest('hex')
    return { job, prompt, directory: flags.get('--cwd') }
  }
  return null
}

function parseCodexCommand(command, cwd, home) {
  return commandParts(command, cwd, home)?.job ?? null
}

function toolDisplay(name, input) {
  let detail = ''
  switch (name) {
    case 'Bash': detail = path.basename(tokenize(input.command)[0]?.[0] || ''); break
    case 'Read': case 'Edit': case 'Write': case 'NotebookEdit':
      detail = path.basename(string(input.file_path)); break
    case 'Grep': case 'Glob': detail = input.pattern; break
    case 'WebFetch':
      try { detail = new URL(string(input.url)).hostname } catch {}
      break
    case 'WebSearch': detail = input.query
  }
  const short = name.startsWith('mcp__') ? name.split('__').at(-1) : name
  return { name, short, detail: clean(detail, DETAIL_MAX) }
}

const ignored = reason => ({ t: 'ignored', reason })
const phases = new Map([['PreToolUse', 'pre'], ['PostToolUse', 'post'], ['PostToolUseFailure', 'fail']])
// `device` names the other computer a hub received this event from. It is undefined for local events.
function normalize(p, { home, device } = {}) {
  if (!validId(p?.session_id)) return ignored('invalid session')
  const cwd = clean(p.cwd, 1024) || null
  const agentId = id(p.agent_id)
  const agentType = clean(p.agent_type)
  const remote = typeof device === 'string' && DEVICE_RE.test(device)
  const where = remote ? ' · ' + device : ''
  const base = {
    sid: p.session_id, cwd, agent: agentId ? { id: agentId, type: agentType } : null,
    project: (clean(path.basename(cwd || ''), LABEL_MAX - where.length) || 'unknown') + where
  }
  function codexJob(command) {
    const job = parseCodexCommand(command, cwd, home)
    // A result file on another computer is not on this disk: never watch that path here.
    if (job?.resultPath && remote) {
      job.resultPath = null
      job.fingerprint = createHash('sha256').update(command.trim()).digest('hex')
    }
    return job
  }
  const hook = p.hook_event_name
  switch (hook) {
    case 'UserPromptSubmit': return { ...base, t: 'prompt', title: clean(p.session_title) }
    case 'SubagentStart': case 'SubagentStop':
      if (!agentId) return ignored('invalid agent')
      return hook === 'SubagentStart' ? { ...base, t: 'agent.start', agentId, agentType }
        : { ...base, t: 'agent.stop', agentId, agentType, output: output(p.last_assistant_message) }
    case 'Notification': {
      const kind = clean(p.notification_type)
      const alert = ['permission_prompt', 'idle_prompt', 'agent_needs_input', 'elicitation_dialog'].includes(kind)
      if (!alert && !['elicitation_complete', 'elicitation_response'].includes(kind)) return ignored('notification')
      return { ...base, t: 'notify', kind, alert, message: clean(p.message, MESSAGE_MAX), title: clean(p.title), agentType }
    }
    case 'SessionEnd': return { ...base, t: 'session.end', reason: clean(p.reason) }
    case 'Stop': {
      if (p.background_tasks != null && !Array.isArray(p.background_tasks)) return ignored('invalid tasks')
      const shells = []
      for (const task of Array.isArray(p.background_tasks) ? p.background_tasks : []) {
        if (task?.type !== 'shell') continue
        const job = codexJob(task.command)
        const exited = /^(completed|failed|killed|exited|done|error|stopped|cancelled)$/i.test(string(task.status))
        if (job) shells.push({ state: exited ? 'exited' : 'running', resultPath: job.resultPath, fingerprint: job.fingerprint })
      }
      return { ...base, t: 'turn.end', shells }
    }
  }
  const phase = phases.get(hook)
  const name = clean(p.tool_name)
  if (!phase || !name) return ignored('unknown hook or missing tool')
  const input = p.tool_input ?? {}
  if (typeof input !== 'object' || Array.isArray(input)) return ignored('invalid input')
  const response = p.tool_response
  const common = { ...base, phase, toolUseId: id(p.tool_use_id) }
  const error = clean(p.error, MESSAGE_MAX)
  const background = input.run_in_background
  if (name === 'Agent' || name === 'Task') {
    const status = response?.status
    return {
      ...common, t: 'agent.call', agentType: clean(input.subagent_type) || 'general-purpose',
      title: clean(input.description) || clean(input.name), background: typeof background === 'boolean' ? background : null,
      agentId: phase === 'post' ? id(response?.agentId) : null,
      status: phase !== 'post' ? null : ['completed', 'async_launched'].includes(status) ? status : 'other',
      output: phase === 'post' ? output(textOf(response?.content)) : '', error, interrupt: p.is_interrupt === true
    }
  }
  const job = name === 'Bash' && codexJob(input.command)
  if (job) {
    const stdout = typeof response === 'string' ? response : string(response?.stdout)
    const duration = p.duration_ms ?? p.durationMs ?? response?.duration_ms ?? response?.durationMs
    return {
      ...common, t: 'codex.call', job, background: background === true,
      durationMs: Number.isFinite(duration) && duration >= 0 ? duration : null,
      error, fallbackReport: output(stdout.match(/^--- Report \([^\n]*\n([\s\S]*)/m)?.[1].trim())
    }
  }
  return {
    ...common, t: 'tool', tool: toolDisplay(name, input),
    handback: name === 'SubagentHandback' && phase === 'pre' && typeof input.message === 'string' ? output(input.message) : null
  }
}

module.exports = { normalize, parseCodexCommand, commandParts, tokenize, actorOf, clean, textOf, validId }
