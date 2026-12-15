const EVENTS = [
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'SubagentStart', 'SubagentStop',
  'Stop', 'Notification', 'SessionEnd', 'UserPromptSubmit'
]

function hookUrl(port) {
  return `http://127.0.0.1:${port}/hook`
}

function isOurs(handler) {
  return handler?.type === 'http' && typeof handler.url === 'string' &&
    /^http:\/\/127\.0\.0\.1:\d+\/hook$/.test(handler.url) &&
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

function update(settings, port) {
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
    if (remaining.length || !groups.length || (port !== undefined && EVENTS.includes(event))) {
      hooks[event] = remaining
    } else {
      delete hooks[event]
    }
  }

  if (port !== undefined) {
    for (const event of EVENTS) {
      if (!Object.hasOwn(hooks, event)) hooks[event] = []
      if (!Array.isArray(hooks[event])) continue
      hooks[event].push({ hooks: [{
        type: 'http', url: hookUrl(port), timeout: 2, headers: { 'X-Crew-Cottage': '1' }
      }] })
    }
  }

  if (Object.keys(hooks).length) result.hooks = hooks
  else if (existing && Object.keys(existing).length) delete result.hooks
  return result
}

function install(settings, port) {
  return update(settings, port)
}

function uninstall(settings) {
  return update(settings)
}

module.exports = { EVENTS, hookUrl, isOurs, install, uninstall }
