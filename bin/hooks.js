const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { parseOptions } = require('../lib/cli')
const { isDeepStrictEqual } = require('node:util')
const { EVENTS, hookUrl, hubTarget, isOurs, install, uninstall } = require('../lib/hooks-config')
const { TOKEN_ENV, SECRET_RE } = require('../lib/hub-config')

function backupFile(file) {
  // Reserve the next available timestamp if two changes happen in one second.
  for (let time = Date.now(); ; time += 1000) {
    const stamp = new Date(time).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
    const backup = file + '.crew-cottage-backup-' + stamp
    try {
      fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL)
      return backup
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
}

function writeSettings(file, content, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  const fd = fs.openSync(temp, 'wx', 0o600)
  try {
    try {
      fs.writeFileSync(fd, content)
      fs.fchmodSync(fd, mode & 0o7777)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

function matches(pattern, url) {
  if (typeof pattern !== 'string') return false
  const parts = pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp('^' + parts.join('.*') + '$').test(url)
}

function ownedEvents(settings) {
  return Object.keys(settings.hooks ?? {}).filter(event => {
    const groups = settings.hooks[event]
    return Array.isArray(groups) && groups.some(group =>
      Array.isArray(group?.hooks) && group.hooks.some(isOurs))
  })
}

function main() {
  const { positionals, values } = parseOptions(['port', 'hub', 'device'], ['dry-run'])
  const [action] = positionals
  if (positionals.length !== 1 || !['install', 'uninstall'].includes(action)) {
    throw new Error('Usage: node bin/hooks.js install|uninstall [--port N | --hub https://<machine>.<tailnet>.ts.net [--device NAME]] [--dry-run]')
  }
  const port = values.port ?? (process.env.CREW_COTTAGE_PORT || '4517')
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('Port must be an integer from 1 to 65535')
  }
  const installing = action === 'install'
  if (values.hub === undefined ? values.device !== undefined : !installing || values.port !== undefined) {
    throw new Error('--hub and --device go together, with install, and without --port')
  }
  // The other computer's own name is a fair default label, cut down to what the hub accepts.
  const hostname = os.hostname().split('.')[0].replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-_]+/, '').slice(0, 24)
  const target = values.hub === undefined ? Number(port) : hubTarget(values.hub, values.device ?? hostname)

  const file = path.join(os.homedir(), '.claude', 'settings.json')
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  let settings = {}
  if (stat) {
    const raw = fs.readFileSync(file, 'utf8')
    try {
      settings = JSON.parse(raw)
    } catch {
      throw new Error(`Invalid JSON in ${file}`)
    }
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      throw new Error(`Expected a JSON object in ${file}`)
    }
  }

  const result = installing ? install(settings, target) : uninstall(settings)
  const content = JSON.stringify(result, null, 2) + '\n'
  const dry = values['dry-run']
  const report = dry ? console.error : console.log
  report(`Settings: ${file}`)
  const changed = !isDeepStrictEqual(settings, result)
  if (dry) process.stdout.write(content)
  if (!changed) report('No changes needed.')
  else if (!dry) {
    if (stat) report('Backup: ' + backupFile(file))
    writeSettings(file, content, stat?.mode ?? 0o600)
  }

  const events = ownedEvents(installing ? result : settings)
  report((dry ? 'Dry run — ' : '') + (installing ? 'Hooked: ' : 'Removed: ') +
    (events.join(', ') || 'none'))
  if (installing) {
    const skipped = EVENTS.filter(event => !events.includes(event))
    if (skipped.length) console.warn('Warning: skipped malformed hook settings for ' + skipped.join(', '))
    const allowed = settings.allowedHttpHookUrls
    const url = hookUrl(target)
    if (allowed !== undefined && !(Array.isArray(allowed) && allowed.some(pattern => matches(pattern, url)))) {
      console.warn(`Warning: allowedHttpHookUrls does not allow ${url}`)
    }
    if (typeof target === 'object') {
      report(`Hub: ${url} as device "${target.device}"`)
      report(`Token: Claude Code reads it from ${TOKEN_ENV} in its own environment. It is not written to settings.json.`)
      const vars = settings.httpHookAllowedEnvVars
      if (vars !== undefined && !(Array.isArray(vars) && vars.includes(TOKEN_ENV))) {
        console.warn(`Warning: httpHookAllowedEnvVars does not allow ${TOKEN_ENV}`)
      }
      // Say whether it is set, never what it is.
      if (!SECRET_RE.test(process.env[TOKEN_ENV] || '')) {
        console.warn(`Warning: ${TOKEN_ENV} is not set in this shell. Until Claude Code starts with it, the hub ` +
          'refuses this computer\'s events (Claude itself is not affected). See docs/DEVICES.md.')
      }
    }
    report('Hooks load at session start. Restart open Claude sessions or review /hooks to pick up changes.')
  }
}

try {
  main()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
