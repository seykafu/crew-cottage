const EVENTS = [
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'SubagentStart', 'SubagentStop',
  'Stop', 'Notification', 'SessionEnd', 'UserPromptSubmit'
]

const { DEVICE_RE } = require('./constants')
const { TOKEN_ENV, TOKEN_HEADER, DEVICE_HEADER, HOST_RE } = require('./hub-config')

// A target is a local port number, or { hub, device } from hubTarget() for a hub on the tailnet.
function hookUrl(target) {
  return typeof target === 'object' ? target.hub + '/hook' : `http://127.0.0.1:${target}/hook`
}

// Only a Tailscale name is accepted: hook payloads hold prompts and tool output, so the installer
// will not point them at an arbitrary web address.
function hubTarget(value, device) {
  let url
  try { url = new URL(value) } catch {}
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/' || !HOST_RE.test(url.hostname) || !url.hostname.endsWith('.ts.net')) {
    throw new Error('--hub must look like https://<machine>.<tailnet>.ts.net (HTTPS, a .ts.net name, nothing after it)')
  }
  if (typeof device !== 'string' || !DEVICE_RE.test(device)) {
    throw new Error('--device must be 1 to 24 letters, digits, "-" or "_", starting with a letter or digit')
  }
  return { hub: url.origin, device }
}

function handlerFor(target) {
  const handler = { type: 'http', url: hookUrl(target), timeout: 2, headers: { 'X-Crew-Cottage': '1' } }
  if (typeof target !== 'object') return handler
  handler.headers[DEVICE_HEADER] = target.device
  // Claude Code fills this in from its own environment. The token itself never enters settings.json.
  handler.headers[TOKEN_HEADER] = '$' + TOKEN_ENV
  handler.allowedEnvVars = [TOKEN_ENV]
  return handler
}

function isOurs(handler) {
  return handler?.type === 'http' && typeof handler.url === 'string' &&
    /^(?:http:\/\/127\.0\.0\.1:\d+|https:\/\/[a-z0-9.-]+\.ts\.net(?::\d+)?)\/hook$/.test(handler.url) &&
    handler.headers?.['X-Crew-Cottage'] === '1'
}

function withoutOurs(groups) {
  return groups.flatMap(group => {
    if (!Array.isArray(group?.hooks)) return [group]
    const hooks = group.hooks.filter(handler => !isOurs(handler))
    if (hooks.length === group.hooks.length) return [group]
    return hooks.length ? [{ ...group, hooks }] : []
  })
}

function update(settings, target) {
  const result = { ...settings }
  const existing = settings.hooks
  if (existing !== undefined && (!existing || typeof existing !== 'object' || Array.isArray(existing))) {
    return result
  }

  const hooks = { ...existing }
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) continue
    const remaining = withoutOurs(groups)
    // Keep the original key position when replacing an event's only group.
    if (remaining.length || !groups.length || (target !== undefined && EVENTS.includes(event))) {
      hooks[event] = remaining
    } else {
      delete hooks[event]
    }
  }

  if (target !== undefined) {
    for (const event of EVENTS) {
      if (!Object.hasOwn(hooks, event)) hooks[event] = []
      if (!Array.isArray(hooks[event])) continue
      hooks[event].push({ hooks: [handlerFor(target)] })
    }
  }

  if (Object.keys(hooks).length) result.hooks = hooks
  else if (existing && Object.keys(existing).length) delete result.hooks
  return result
}

function install(settings, target) {
  return update(settings, target)
}

function uninstall(settings) {
  return update(settings)
}

module.exports = { EVENTS, hookUrl, hubTarget, isOurs, install, uninstall }
