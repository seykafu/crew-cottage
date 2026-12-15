const path = require('node:path').posix
const { tokenize, commandParts } = require('./normalize')

const secrets = /sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[\w-]*\.[\w-]+\.[\w-]+|Bearer\s+\S+|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|[A-Za-z0-9+_=-]{32,}/g
const scan = text => text.replace(secrets, '<secret>')
const ids = new Map([['session_id','sess'], ['agent_id','agent'], ['agentId','agent'], ['tool_use_id','toolu'], ['id','id']])
const keep = new Set(['hook_event_name','tool_name','notification_type','permission_mode','subagent_type',
  'agent_type','status','reason','type','model','effort','isolation'])
const paths = new Set(['cwd','transcript_path','agent_transcript_path','file_path','path','outputFile',
  'backgroundOutputPath','scratchpad_dir','notebook_path'])
const hide = text => '<redacted:' + Array.from(text).length + '>'
const quote = word => /\s/.test(word) ? "'" + word.replaceAll("'", "'\\''") + "'" : word

const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function createRedactor({ home, username = path.basename(home) }) {
  const maps = new Map()
  const slug = home && new RegExp(escapePattern(home.replaceAll('/', '-')), 'gi')
  const names = [...new Set([username, path.basename(home)])]
    .filter(name => name && Array.from(name).length >= 3)
    .sort((a, b) => b.length - a.length)
  const identity = names.length && new RegExp(names.map(escapePattern).join('|'), 'gi')

  function sanitize(value) {
    // Scan before substitutions so a name inside a token cannot break its signature.
    let safe = scan(value)
    if (slug) safe = safe.replace(slug, '-home-user')
    if (identity) safe = safe.replace(identity, 'user')
    return scan(safe)
  }

  function redactPath(value) {
    if (home && (value === home || value.startsWith(home + '/'))) value = '/home/user' + value.slice(home.length)
    return value.replace(/\/(?:Users|home)\/[^/]+(?=\/|$)/g, '/home/user')
  }
  function command(value) {
    const parts = commandParts(value, '', home)
    if (parts) {
      const { job, prompt, directory } = parts
      const words = [job.script + '.sh', quote(redactPath(prompt)), '--tier', job.tier]
      if (job.resume) words.push('--resume')
      if (job.readOnly) words.push('--read-only')
      if (directory) words.push('--cwd', quote(redactPath(directory)))
      return words.join(' ')
    }
    const [first, ...args] = tokenize(value).flat()
    if (!first) return ''
    const flags = args.map(x => x.split('=')[0]).filter(x => /^--?[A-Za-z][\w-]*$/.test(x))
    return [path.basename(first.split('=')[0]), ...flags].join(' ')
  }
  function walk(value, key, block = false, sensitive = false) {
    sensitive ||= key !== 'tool_use_id' && /key|token|secret|password|passwd|authorization|cookie|credential/i.test(key)
    if (Array.isArray(value)) return value.map(x => walk(x, '', key === 'content', sensitive))
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k,v]) =>
        [k, block && k === 'text' && typeof v === 'string' ? hide(v) : walk(v, k, false, sensitive)]))
    }
    if (typeof value !== 'string') return value
    if (sensitive) return '<secret>'
    if (ids.has(key)) {
      const prefix = ids.get(key)
      if (!maps.has(prefix)) maps.set(prefix, new Map())
      const map = maps.get(prefix)
      if (!map.has(value)) map.set(value, prefix + '-' + (map.size + 1))
      return map.get(value)
    }
    if (keep.has(key)) return sanitize(value)
    if (key === 'command') return sanitize(command(value))
    if (paths.has(key) || /^(?:~?\/)\S*$/.test(value)) return sanitize(redactPath(value))
    return hide(value)
  }
  return payload => walk(payload, '')
}

module.exports = { createRedactor, hasSecret: value => scan(value) !== value }
