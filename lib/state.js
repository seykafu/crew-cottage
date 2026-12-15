const path = require('node:path')

function createState() {
  let eventCount = 0
  let lastEvent = null
  return {
    applyEvent(payload) {
      eventCount++
      const field = key => typeof payload?.[key] === 'string' ? payload[key] : null
      lastEvent = {
        hook_event_name: field('hook_event_name'),
        tool_name: field('tool_name'),
        session_id: field('session_id'),
        cwdName: path.basename(field('cwd') || '') || null
      }
    },
    snapshot() {
      return { version: 1, now: new Date().toISOString(), eventCount, lastEvent, agents: [] }
    }
  }
}

module.exports = { createState }
