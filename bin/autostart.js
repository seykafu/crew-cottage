const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { randomUUID } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { parseOptions } = require('../lib/cli')
const {
  LABEL, DEFAULT_PORT, parsePort, plist, installedPort, installedNode, stableNodePath, versionSpecific
} = require('../lib/autostart')

function run(cmd, args) {
  return spawnSync(cmd, args, { encoding: 'utf8' })
}

function probe(port) {
  return new Promise(resolve => {
    const socket = net.createConnection(port, '127.0.0.1')
    function finish(busy) {
      socket.destroy()
      resolve(busy)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(500, () => finish(false))
  })
}

function writePlist(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  const fd = fs.openSync(temp, 'wx', 0o600)
  try {
    try {
      fs.writeFileSync(fd, content)
      fs.fchmodSync(fd, 0o644)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
}

function check(result, action) {
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(result.stderr?.trim() || `launchctl ${action} failed (exit ${result.status})`)
  }
}

function notLoaded(result) {
  return result.status === 113 || result.status === 3 ||
    /could not find service|no such process|not loaded/i.test(result.stderr)
}

async function execute(args, {
  platform = process.platform, home = os.homedir(), env = process.env,
  execPath = process.execPath, realpathSync, accessSync, existsSync = fs.existsSync,
  uid = process.getuid?.(), root = path.resolve(__dirname, '..'),
  run: launch = run, probe: busy = probe, out = console.log, warn = console.error
}) {
  if (platform !== 'darwin') {
    throw new Error('Autostart is macOS only. Use your platform’s service manager to run node server.js.')
  }
  const { positionals, values } = parseOptions(['port'], ['dry-run'], args)
  const [action] = positionals
  const dry = values['dry-run']
  if (positionals.length !== 1 || !['install', 'uninstall', 'status'].includes(action) ||
      (action !== 'install' && values.port !== undefined) || (action === 'status' && dry)) {
    throw new Error('Usage: node bin/autostart.js install [--port N] [--dry-run] | uninstall [--dry-run] | status')
  }
  const file = path.join(home, 'Library', 'LaunchAgents', LABEL + '.plist')
  const domain = 'gui/' + uid
  const job = domain + '/' + LABEL
  const exists = existsSync(file)
  if (action === 'status') {
    const result = launch('launchctl', ['print', job])
    if (result.error) throw result.error
    out(`Plist: ${exists ? 'present' : 'absent'} (${file})`)
    out(`Loaded: ${result.status === 0 ? 'yes' : 'no'}`)
    const content = exists ? fs.readFileSync(file, 'utf8') : ''
    out('Port: ' + installedPort(content))
    const node = installedNode(content)
    if (node && !existsSync(node)) out('Node path is missing: ' + node)
    return
  }

  const bootout = ['bootout', job]
  if (action === 'uninstall') {
    if (dry) {
      out('launchctl ' + bootout.join(' '))
      out('Would remove if present: ' + file)
      return
    }
    const result = launch('launchctl', bootout)
    // Some macOS versions report a generic I/O error for an unloaded job.
    const absent = result.status !== 0 && !result.error &&
      (notLoaded(result) || notLoaded(launch('launchctl', ['print', job])))
    if (!absent) check(result, 'bootout')
    if (exists) fs.unlinkSync(file)
    out(!exists && absent ? 'Nothing to remove.' : 'Removed ' + LABEL)
    return
  }

  const port = values.port === undefined ? undefined : parsePort(values.port)
  const log = path.resolve(env.CREW_COTTAGE_HOME || path.join(home, '.crew-cottage'), 'office.log')
  const node = stableNodePath({ env, execPath, realpathSync, accessSync })
  const content = plist({ node, root, log, port })
  const bootstrap = ['bootstrap', domain, file]
  out('Log: ' + log)
  out('Stop with npm run unautostart')
  if (versionSpecific(node)) out('Note: Upgrading Node may require running npm run autostart again.')
  if (dry) {
    out(content)
    out('launchctl ' + bootout.join(' '))
    out(`launchctl bootstrap ${domain} '${file.replaceAll("'", "'\\''")}'`)
    return
  }

  fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 })
  fs.closeSync(fs.openSync(log, 'a', 0o600))
  if (exists && fs.readFileSync(file, 'utf8') === content) out('No changes needed.')
  else {
    writePlist(file, content)
    out('Wrote ' + file)
  }

  // Reload even an unchanged plist in case the job was unloaded.
  launch('launchctl', bootout)
  if (await busy(port ?? DEFAULT_PORT)) {
    warn(`Warning: another copy of the office or another program holds port ${port ?? DEFAULT_PORT}. launchd will keep retrying until it is free.`)
  }
  check(launch('launchctl', bootstrap), 'bootstrap')
  out('Loaded ' + LABEL)
}

async function main(args, options = {}) {
  try {
    await execute(args, options)
    return 0
  } catch (error) {
    const warn = options.warn ?? console.error
    warn(error.message)
    return 1
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code })
}

module.exports = { main }
