// Hub mode settings: node bin/hub.js enable|disable|status|token|pair|unpair
// Everything is kept in config.json in the data directory. The running office re-reads it when it changes.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { parseOptions } = require('../lib/cli')
const {
  CONFIG_FILE, PAIR_FILE, TOKEN_ENV, PAIR_MS, SECRET_RE, HOST_RE, newSecret, parseHub, newPairCode, codeHash
} = require('../lib/hub-config')

const usage = `Usage: node bin/hub.js <command>
  enable --host <machine>.<tailnet>.ts.net [--port N] [--login you@example.com[,other@example.com]]
  disable            turn hub mode off (the token is kept for next time)
  status             show the settings, never the secrets
  token [--rotate]   print the token other computers send with their hook events
  pair               print a one-time code that pairs one browser
  unpair             sign every paired browser out`

function main() {
  const { positionals, values } = parseOptions(['host', 'port', 'login'], ['rotate'])
  const [command] = positionals
  const dir = process.env.CREW_COTTAGE_HOME || path.join(os.homedir(), '.crew-cottage')
  const file = path.join(dir, CONFIG_FILE)
  const pairFile = path.join(dir, PAIR_FILE)
  const allowed = { enable: ['host', 'port', 'login'], token: ['rotate'] }[command] || []
  const known = ['enable', 'disable', 'status', 'token', 'pair', 'unpair'].includes(command)
  if (positionals.length !== 1 || !known || Object.keys(values).some(name => !allowed.includes(name))) {
    throw new Error(usage)
  }

  let config = {}
  if (fs.existsSync(file)) {
    try { config = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { throw new Error(`Invalid JSON in ${file}`) }
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error(`Expected a JSON object in ${file}`)
  }
  const hub = config.hub && typeof config.hub === 'object' && !Array.isArray(config.hub) ? { ...config.hub } : {}

  // Owner-only at every step: the temp file is created 0600 and renamed over the old one.
  function write(target, value) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const temp = target + '.' + randomUUID() + '.tmp'
    try {
      fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
      fs.renameSync(temp, target)
    } finally {
      fs.rmSync(temp, { force: true })
    }
  }
  const save = () => write(file, { ...config, hub })
  const ready = () => parseHub(JSON.stringify({ hub })).hub
  function needHub() {
    if (!ready()) throw new Error('Hub mode is not on. Run: npm run hub -- enable --host <machine>.<tailnet>.ts.net')
  }
  const restart = 'Restart the office (stop it, then npm start) so it opens or closes the hub port.'

  switch (command) {
    case 'enable': {
      let hosts = hub.hosts
      if (values.host !== undefined) {
        hosts = values.host.split(',').map(x => x.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, ''))
      }
      if (!Array.isArray(hosts) || !hosts.length || !hosts.every(x => typeof x === 'string' && HOST_RE.test(x) && x.endsWith('.ts.net'))) {
        throw new Error('Give the hub\'s Tailscale name: --host <machine>.<tailnet>.ts.net ("tailscale status" shows it)')
      }
      const main = Number(process.env.CREW_COTTAGE_PORT || 4517)
      const port = values.port !== undefined ? values.port : String(Number.isInteger(hub.port) && hub.port ? hub.port : main + 1)
      if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535 || Number(port) === main) {
        throw new Error('The hub port must be an integer from 1 to 65535, and not the office\'s own port')
      }
      if (values.login !== undefined) {
        hub.logins = values.login.split(',').map(x => x.trim().toLowerCase()).filter(Boolean)
      }
      Object.assign(hub, { enabled: true, hosts, port: Number(port) })
      if (!SECRET_RE.test(hub.token || '')) hub.token = newSecret()
      if (!SECRET_RE.test(hub.cookieKey || '')) hub.cookieKey = newSecret()
      if (!ready()) throw new Error(`The hub section of ${file} has a value this command cannot repair. Fix or remove it.`)
      save()
      console.log(`Hub mode is on in ${file}`)
      console.log(`Names: ${hosts.join(', ')}`)
      console.log(`Hub port: 127.0.0.1:${port} (only Tailscale should connect to it)`)
      console.log('Tailscale logins allowed: ' + (hub.logins?.length ? hub.logins.join(', ') : 'any device on your tailnet'))
      console.log('Next:')
      console.log('  1. ' + restart)
      console.log(`  2. tailscale serve --bg ${port}`)
      console.log('  3. npm run hub -- token    (the token for your other computers)')
      console.log('  4. npm run hub -- pair     (a code for each browser)')
      break
    }
    case 'disable':
      hub.enabled = false
      if (config.hub) save()
      fs.rmSync(pairFile, { force: true })
      console.log('Hub mode is off. The office refuses everything on the hub port from now on.')
      console.log(restart)
      console.log('Then stop publishing it: tailscale serve reset')
      break
    case 'status': {
      const on = ready()
      console.log('Hub mode: ' + (on ? 'on' : hub.enabled === true ? 'off (the settings are not valid)' : 'off'))
      if (Array.isArray(hub.hosts) && hub.hosts.length) console.log('Names: ' + hub.hosts.join(', '))
      if (hub.port) console.log(`Hub port: 127.0.0.1:${hub.port}`)
      console.log('Token: ' + (SECRET_RE.test(hub.token || '') ? 'set' : 'none'))
      if (on) console.log('Tailscale logins allowed: ' + (on.logins.length ? on.logins.join(', ') : 'any device on your tailnet'))
      let pending = null
      try { pending = JSON.parse(fs.readFileSync(pairFile, 'utf8')).expiresAt } catch {}
      if (on && pending > Date.now()) console.log(`A pairing code is waiting (about ${Math.ceil((pending - Date.now()) / 60000)} min left)`)
      break
    }
    case 'token':
      needHub()
      if (values.rotate) {
        hub.token = newSecret()
        save()
        console.error(`New token saved. Every other computer needs it in ${TOKEN_ENV} before the hub accepts its events again.`)
      }
      // Only the token goes to stdout, so it can be piped straight into a password manager or ssh.
      console.log(hub.token)
      if (process.stdout.isTTY) console.error(`Put it in ${TOKEN_ENV} on each other computer. Treat it like a password.`)
      break
    case 'pair': {
      needHub()
      const code = newPairCode()
      write(pairFile, { hash: codeHash(code), expiresAt: Date.now() + PAIR_MS })
      console.log(`Open https://${hub.hosts[0]}/pair in the browser you want to pair and type:`)
      console.log(`  ${code.slice(0, 4)}-${code.slice(4)}`)
      console.log('It works once and lasts 10 minutes. The office must be running.')
      break
    }
    case 'unpair':
      needHub()
      hub.cookieKey = newSecret()
      save()
      fs.rmSync(pairFile, { force: true })
      console.log('Every browser is signed out. Pair again with: npm run hub -- pair')
  }
}

try {
  main()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
