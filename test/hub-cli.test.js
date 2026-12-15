const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')
const { spawnSync } = require('node:child_process')
const { createServer } = require('../server')
const { parseHub, codeHash, COOKIE } = require('../lib/hub-config')

const HOST = 'hub.tail1234.ts.net'

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-hub-cli-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const dir = path.join(home, 'data')
  const file = path.join(dir, 'config.json')
  const said = []
  function run(...args) {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../bin/hub.js'), ...args], {
      env: { ...process.env, HOME: home, CREW_COTTAGE_HOME: dir, CREW_COTTAGE_PORT: '' }, encoding: 'utf8'
    })
    if (result.error) throw result.error
    if (args[0] !== 'token') said.push(result.stdout, result.stderr)
    return result
  }
  const hub = () => JSON.parse(fs.readFileSync(file, 'utf8')).hub
  return { home, dir, file, run, hub, said }
}

test('enable writes an owner-only config with a fresh token and never prints it', t => {
  const { dir, file, run, hub, said } = fixture(t)
  assert.match(run('status').stdout, /Hub mode: off\nToken: none\n$/)
  assert.equal(fs.existsSync(dir), false)
  for (const command of ['token', 'pair', 'unpair']) {
    const result = run(command)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Hub mode is not on/)
  }
  assert.equal(fs.existsSync(dir), false)

  const enabled = run('enable', '--host', 'HTTPS://Hub.Tail1234.ts.net/', '--login', 'Kasey@Example.com')
  assert.equal(enabled.status, 0, enabled.stderr)
  assert.match(enabled.stdout, /tailscale serve --bg 4518/)
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.deepEqual(fs.readdirSync(dir), ['config.json'])
  const first = hub()
  assert.deepEqual(Object.keys(first).sort(), ['cookieKey', 'enabled', 'hosts', 'logins', 'port', 'token'])
  assert.deepEqual([first.enabled, first.hosts, first.port, first.logins], [true, [HOST], 4518, ['kasey@example.com']])
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/)
  assert.match(first.cookieKey, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(first.token, first.cookieKey)
  // What the CLI writes is what the server accepts.
  assert.deepEqual(parseHub(fs.readFileSync(file, 'utf8')).hub, { hosts: [HOST], logins: ['kasey@example.com'],
    port: 4518, token: first.token, cookieKey: first.cookieKey })

  // Enabling again changes settings, not secrets. Other keys in the file are kept.
  fs.writeFileSync(file, JSON.stringify({ theme: 'night', hub: { ...first, note: 'mine' } }))
  assert.equal(run('enable', '--port', '4600', '--login=').status, 0)
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { theme: 'night',
    hub: { ...first, note: 'mine', port: 4600, logins: [] } })
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.match(run('status').stdout, /Hub mode: on\nNames: hub\.tail1234\.ts\.net\nHub port: 127\.0\.0\.1:4600\nToken: set\nTailscale logins allowed: any device on your tailnet\n$/)

  // `token` prints the token and nothing else on stdout. `--rotate` replaces it.
  const shown = run('token')
  assert.equal(shown.stdout, first.token + '\n')
  const rotated = run('token', '--rotate')
  assert.equal(rotated.status, 0)
  assert.notEqual(rotated.stdout, shown.stdout)
  assert.equal(rotated.stdout, hub().token + '\n')
  assert.doesNotMatch(rotated.stderr, new RegExp(hub().token))
  assert.equal(hub().cookieKey, first.cookieKey)

  // `unpair` replaces only the cookie key. `disable` keeps both secrets for next time.
  const before = hub()
  assert.equal(run('unpair').status, 0)
  assert.equal(hub().token, before.token)
  assert.notEqual(hub().cookieKey, before.cookieKey)
  assert.equal(run('pair').status, 0)
  assert.equal(run('disable').status, 0)
  assert.equal(fs.existsSync(path.join(dir, 'pair.json')), false)
  assert.deepEqual({ ...hub(), enabled: true }, { ...before, cookieKey: hub().cookieKey })
  assert.equal(parseHub(fs.readFileSync(file, 'utf8')).hub, null)
  assert.match(run('status').stdout, /^Hub mode: off\n/)
  assert.equal(run('enable').status, 0)
  assert.equal(hub().token, before.token)

  // Every secret the file ever held stayed out of every other command's output.
  const output = said.join('\n')
  for (const secret of [first.token, first.cookieKey, before.token, before.cookieKey, hub().cookieKey]) {
    assert.ok(!output.includes(secret))
  }
})

test('bad input is refused and never overwrites the config', t => {
  const { dir, file, run } = fixture(t)
  for (const args of [[], ['bogus'], ['enable'], ['enable', '--host', 'example.com'], ['enable', '--host', 'hub.ts.net.evil.example'],
    ['enable', '--host', HOST, '--port', '4517'], ['enable', '--host', HOST, '--port', '0'], ['enable', '--host', HOST, '--port', 'x'],
    ['status', '--rotate'], ['pair', '--host', HOST], ['token', 'extra']]) {
    const result = run(...args)
    assert.equal(result.status, 1, args.join(' '))
    assert.ok(result.stderr.length > 0)
    assert.equal(fs.existsSync(dir), false, args.join(' '))
  }
  fs.mkdirSync(dir)
  fs.writeFileSync(file, '{')
  const result = run('enable', '--host', HOST)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Invalid JSON/)
  assert.equal(fs.readFileSync(file, 'utf8'), '{')
})

test('a pairing code from the CLI pairs one browser on a running office, once', async t => {
  const { dir, run } = fixture(t)
  assert.equal(run('enable', '--host', HOST).status, 0)
  const app = createServer({ port: 0, hubPort: 0, dir, userHome: '/home/user', record: false })
  t.after(() => app.server.listening && app.close())
  try { await app.listen() } catch (error) {
    if (error.code === 'EPERM' && error.syscall === 'listen') return t.skip('Sandbox denied loopback listen')
    throw error
  }
  const port = app.hubServer.address().port
  const pairing = run('pair')
  assert.equal(pairing.status, 0, pairing.stderr)
  assert.match(pairing.stdout, /https:\/\/hub\.tail1234\.ts\.net\/pair/)
  const [, code] = /^ {2}([A-Z2-9]{4}-[A-Z2-9]{4})$/m.exec(pairing.stdout)
  // Only a hash of the code is on disk, owner-only, with a ten-minute life.
  const file = path.join(dir, 'pair.json')
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.deepEqual(Object.keys(saved), ['hash', 'expiresAt'])
  assert.equal(saved.hash, codeHash(code))
  assert.ok(!fs.readFileSync(file, 'utf8').includes(code.replace('-', '')))
  assert.ok(saved.expiresAt > Date.now() && saved.expiresAt <= Date.now() + 10 * 60 * 1000)
  assert.match(run('status').stdout, /A pairing code is waiting/)

  const submit = () => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/pair', agent: false, headers: {
      host: HOST, origin: 'https://' + HOST, 'content-type': 'application/x-www-form-urlencoded' } }, res => {
      res.resume()
      res.on('end', () => resolve(res))
    })
    req.on('error', reject)
    req.end('code=' + code)
  })
  const paired = await submit()
  assert.equal(paired.statusCode, 303)
  assert.match(paired.headers['set-cookie'][0], new RegExp('^' + COOKIE + '=.*HttpOnly; Secure; SameSite=Lax$'))
  assert.equal(fs.existsSync(file), false)
  assert.equal((await submit()).statusCode, 403)
})
