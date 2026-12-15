// Hub mode over real loopback sockets. There is no tailnet here: `proxy()` stands in for
// `tailscale serve` (TLS already ended, Host kept, forwarding and identity headers added).
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const os = require('node:os')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createServer } = require('../server')
const { record } = require('../bin/record-fixtures')
const { install, hubTarget } = require('../lib/hooks-config')
const { newSecret, mintSession, codeHash, COOKIE, SESSION_MS, PAIR_MS, TOKEN_ENV } = require('../lib/hub-config')

const HOST = 'hub.tail1234.ts.net'
const LOGIN = 'kasey@example.com'
const payload = { hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/work/crew-cottage' }
// Real sockets: a broken stream should fail the test, not hang the run.
const socketTest = (name, fn) => test(name, { timeout: 30000 }, fn)

function send(port, { method = 'GET', url = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: url, headers, agent: false }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

// Opens an event stream and hands back its frames one at a time.
function stream(port, headers) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/events', headers, agent: false }, res => {
      let buffer = '', wake = null, ended = false
      res.setEncoding('utf8')
      res.on('data', text => { buffer += text; wake?.() })
      res.on('close', () => { ended = true; wake?.() })
      res.on('error', () => {})
      resolve({
        status: res.statusCode, headers: res.headers,
        get ended() { return ended },
        async next() {
          while (!buffer.includes('\n\n')) {
            if (ended) return null
            await new Promise(done => { wake = done })
          }
          const frame = buffer.slice(0, buffer.indexOf('\n\n'))
          buffer = buffer.slice(frame.length + 2)
          return frame
        },
        close: () => req.destroy()
      })
    })
    req.on('error', reject)
  })
}

async function start(t, { hub = {}, record = false, config = true, mode = 0o600 } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'crew-hub-'))
  const clock = require('./helpers/clock').clock(Date.parse('2026-12-15T15:00:00Z'))
  const secrets = { token: newSecret(), cookieKey: newSecret() }
  const settings = { enabled: true, hosts: [HOST], port: 0, ...secrets, ...hub }
  const file = path.join(dir, 'config.json')
  const save = async next => {
    await fs.writeFile(file + '.tmp', JSON.stringify({ hub: Object.assign(settings, next) }), { mode })
    await fs.rename(file + '.tmp', file)
  }
  if (config) await save({})
  const logs = []
  const original = { log: console.log, error: console.error, warn: console.warn }
  for (const name of Object.keys(original)) console[name] = (...args) => logs.push(args.join(' '))
  const app = createServer({ port: 0, hubPort: 0, userHome: '/home/user', dir, now: clock.now, timers: clock.timers, record })
  t.after(async () => {
    Object.assign(console, original)
    if (app.server.listening) await app.close()
    await fs.rm(dir, { recursive: true, force: true })
  })
  try { await app.listen() } catch (error) {
    if (error.code === 'EPERM' && error.syscall === 'listen') return t.skip('Sandbox denied loopback listen')
    throw error
  }
  const main = app.server.address().port
  const hubPort = app.hubServer.listening ? app.hubServer.address().port : null
  const pair = async (code, expiresAt = clock.now() + PAIR_MS) => {
    await fs.writeFile(path.join(dir, 'pair.json'), JSON.stringify({ hash: codeHash(code), expiresAt }), { mode: 0o600 })
  }
  const cookie = () => COOKIE + '=' + mintSession(settings.cookieKey, clock.now())
  // A header set to undefined is left out of the request.
  const hook = (body, headers = {}) => send(hubPort, { method: 'POST', url: '/hook', body: JSON.stringify(body),
    headers: Object.fromEntries(Object.entries({ host: HOST, 'content-type': 'application/json',
      'x-crew-cottage-token': settings.token, 'x-crew-cottage-device': 'laptop', ...headers })
      .filter(([, value]) => value !== undefined)) })
  return { app, dir, main, hubPort, logs, settings, save, pair, cookie, hook, ...clock }
}

// What `tailscale serve` does to a request before it reaches the hub port.
async function proxy(t, target, { login = LOGIN } = {}) {
  const server = http.createServer((req, res) => {
    const headers = { ...req.headers }
    for (const name of Object.keys(headers)) if (/^(?:tailscale-|x-forwarded-|forwarded$)/.test(name)) delete headers[name]
    Object.assign(headers, { 'x-forwarded-for': '100.64.0.7', 'x-forwarded-host': req.headers.host, 'x-forwarded-proto': 'https' })
    if (login) headers['tailscale-user-login'] = login
    const up = http.request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers, agent: false }, back => {
      res.writeHead(back.statusCode, back.headers)
      back.pipe(res)
    })
    up.on('error', () => res.destroy())
    up.on('response', back => back.on('error', () => res.destroy()))
    res.on('close', () => up.destroy())
    req.pipe(up)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  return server.address().port
}

socketTest('with no config the office is local only', async t => {
  const office = await start(t, { config: false })
  if (!office) return
  const { app, main, dir } = office
  assert.equal(app.hubServer.listening, false)
  assert.equal(app.hubAddress(), null)
  const local = { host: '127.0.0.1:' + main }
  for (const host of [HOST, HOST + ':443', 'foreign', '127.0.0.1', 'localhost:1']) {
    assert.equal((await send(main, { url: '/api/state', headers: { host } })).status, 403)
    assert.equal((await send(main, { method: 'POST', url: '/hook', body: '{}', headers: { host, 'content-type': 'application/json' } })).status, 403)
  }
  // Local hooks ignore hub tokens and device names.
  const posted = await send(main, { method: 'POST', url: '/hook', body: JSON.stringify(payload), headers: {
    ...local, 'content-type': 'application/json', 'x-crew-cottage-token': 'anything', 'x-crew-cottage-device': 'laptop'
  } })
  assert.equal(posted.status, 200)
  assert.equal(posted.text, '')
  const state = JSON.parse((await send(main, { url: '/api/state', headers: local })).text)
  assert.equal(state.kasey.sessions[0].project, 'crew-cottage')
  const events = await stream(main, local)
  assert.deepEqual([events.headers['content-type'], events.headers['cache-control'], events.headers['x-accel-buffering']],
    ['text/event-stream', 'no-cache', undefined])
  events.close()
  assert.equal((await send(main, { url: '/pair', headers: local })).status, 404)
  await app.close()
  assert.deepEqual(await fs.readdir(dir), ['state.json'])
})

socketTest('a switched-off, broken or readable-by-others hub section opens nothing', async t => {
  for (const options of [{ hub: { enabled: false } }, { hub: { hosts: [] } }, { hub: { token: 'short' } },
    { hub: { hosts: ['not a host'] } }, { hub: { logins: 'kasey@example.com' } }, { mode: 0o644 }]) {
    const office = await start(t, options)
    if (!office) return
    assert.equal(office.app.hubServer.listening, false, JSON.stringify(options))
    assert.equal(office.app.hubAddress(), null)
    // A proxy pointed at the local port by mistake gets the same refusal as any foreign Host.
    assert.equal((await send(office.main, { url: '/api/state', headers: { host: HOST } })).status, 403)
    const said = office.logs.join('\n')
    assert.equal(/Hub mode is off/.test(said), options.hub?.enabled !== false)
    assert.ok(!said.includes(office.settings.token) && !said.includes(office.settings.cookieKey))
    await office.app.close()
  }
})

socketTest('the hub port takes hook posts only with the allowed host and the right token', async t => {
  const office = await start(t)
  if (!office) return
  const { app, main, hubPort, hook, settings, advance } = office
  assert.equal(app.hubServer.address().address, '127.0.0.1')
  // Idle connections from the proxy are kept longer than the proxy keeps them, so no post meets a closing socket.
  assert.ok(app.hubServer.keepAliveTimeout > 90000)
  assert.equal(app.server.keepAliveTimeout, 5000)
  assert.deepEqual(app.hubAddress(), { hosts: [HOST], port: hubPort })

  const refused = [
    [401, { 'x-crew-cottage-token': undefined }],
    [401, { 'x-crew-cottage-token': '' }],
    [401, { 'x-crew-cottage-token': newSecret() }],
    [401, { 'x-crew-cottage-token': settings.token + 'x' }],
    [401, { 'x-crew-cottage-token': '$' + TOKEN_ENV }],
    [401, { 'x-crew-cottage-token': settings.cookieKey }],
    [403, { host: 'other.tail1234.ts.net' }],
    [403, { host: 'evil.example' }],
    [403, { host: HOST + ':8443' }],
    [403, { host: '127.0.0.1:' + hubPort }],
    [403, { host: 'localhost:' + hubPort }],
    [403, { origin: 'https://' + HOST }],
    [403, { 'tailscale-funnel-request': '?1' }],
    [403, { 'x-forwarded-proto': 'http' }]
  ]
  for (const [status, headers] of refused) {
    const res = await hook(payload, headers)
    assert.equal(res.status, status, JSON.stringify(headers))
    assert.equal(res.text, '')
  }
  // The token is for hook posts only. It opens nothing a browser asks for.
  for (const url of ['/', '/api/state', '/api/history?actor=writer', '/events', '/game.js']) {
    const res = await send(hubPort, { url, headers: { host: HOST, 'x-crew-cottage-token': settings.token } })
    assert.ok([303, 401].includes(res.status), url)
    assert.equal(res.text, '')
  }
  await advance(50)
  const local = { host: '127.0.0.1:' + main }
  const count = async () => JSON.parse((await send(main, { url: '/api/state', headers: local })).text).eventCount
  assert.equal(await count(), 0)

  for (const host of [HOST, HOST + ':443', HOST.toUpperCase()]) {
    const res = await hook(payload, { host, 'x-forwarded-for': '100.64.0.7', 'x-forwarded-proto': 'https' })
    assert.equal(res.status, 200)
    assert.equal(res.headers['content-length'], '0')
    assert.equal(res.text, '')
  }
  // The same fail-safe answers as the local port once the sender is known.
  assert.equal((await hook(payload, { 'content-type': 'text/plain' })).status, 200)
  assert.equal((await send(hubPort, { method: 'POST', url: '/hook', body: '{', headers: { host: HOST,
    'content-type': 'application/json', 'x-crew-cottage-token': settings.token } })).status, 200)
  assert.equal(await count(), 3)

  // Device names: the header as sent, or "remote" when it is missing or not a plain name.
  await hook({ ...payload, session_id: 'nameless' }, { 'x-crew-cottage-device': undefined })
  await hook({ ...payload, session_id: 'odd' }, { 'x-crew-cottage-device': '<img src=x>' })
  const state = JSON.parse((await send(main, { url: '/api/state', headers: local })).text)
  assert.deepEqual(state.kasey.sessions.map(x => x.project),
    ['crew-cottage · laptop', 'crew-cottage · remote', 'crew-cottage · remote'])

  // The hub's own hooks keep posting to the local port with no token, and are not labelled.
  const own = await send(main, { method: 'POST', url: '/hook', body: JSON.stringify({ ...payload, session_id: 'own' }),
    headers: { ...local, 'content-type': 'application/json' } })
  assert.equal(own.status, 200)
  const after = JSON.parse((await send(main, { url: '/api/state', headers: local })).text)
  assert.equal(after.kasey.sessions.at(-1).project, 'crew-cottage')
  // With hub mode on, anything that carries a proxy's headers is refused on the local port,
  // even with a local Host: a far-end client chooses its own Host header.
  for (const name of ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'forwarded', 'tailscale-user-login']) {
    assert.equal((await send(main, { url: '/api/state', headers: { ...local, [name]: 'x' } })).status, 403, name)
    assert.equal((await send(main, { method: 'POST', url: '/hook', body: JSON.stringify(payload),
      headers: { ...local, 'content-type': 'application/json', [name]: 'x' } })).status, 403, name)
  }
})

socketTest('an optional Tailscale login list is checked before anything else is answered', async t => {
  const office = await start(t, { hub: { logins: [LOGIN] } })
  if (!office) return
  const { hubPort, hook, pair, cookie } = office
  assert.equal((await hook(payload)).status, 403)
  assert.equal((await hook(payload, { 'tailscale-user-login': 'someone@else.example' })).status, 403)
  assert.equal((await hook(payload, { 'tailscale-user-login': 'Kasey@Example.com' })).status, 200)
  assert.equal((await send(hubPort, { url: '/pair', headers: { host: HOST } })).status, 403)
  assert.equal((await send(hubPort, { url: '/api/state', headers: { host: HOST, cookie: cookie() } })).status, 403)
  assert.equal((await send(hubPort, { url: '/api/state', headers: { host: HOST, cookie: cookie(), 'tailscale-user-login': LOGIN } })).status, 200)
  // The simulated proxy drops a login the client made up and sets its own, as Tailscale does.
  await pair('ABCDEFGH')
  const guest = await proxy(t, hubPort, { login: 'guest@example.com' })
  const form = { method: 'POST', url: '/pair', body: 'code=ABCDEFGH', headers: { host: HOST, origin: 'https://' + HOST,
    'content-type': 'application/x-www-form-urlencoded', 'tailscale-user-login': LOGIN } }
  assert.equal((await send(guest, form)).status, 403)
  assert.equal((await send(await proxy(t, hubPort), form)).status, 303)
})

socketTest('a browser pairs once with a short-lived code and then holds an HttpOnly cookie', async t => {
  const office = await start(t)
  if (!office) return
  const { hubPort, dir, pair, save, advance, now, settings } = office
  const browser = (url, headers = {}, extra = {}) => send(hubPort, { url, headers: { host: HOST, ...headers }, ...extra })
  const submit = (code, headers = {}) => browser('/pair', { origin: 'https://' + HOST,
    'content-type': 'application/x-www-form-urlencoded', ...headers }, { method: 'POST', body: 'code=' + encodeURIComponent(code) })

  // Not paired: pages go to the pairing form, everything else is refused with no body.
  const home = await browser('/', { accept: 'text/html' })
  assert.equal(home.status, 303)
  assert.equal(home.headers.location, '/pair')
  for (const url of ['/api/state', '/api/roster', '/api/history?actor=writer', '/events', '/game.js', '/assets/manifest.json']) {
    const res = await browser(url)
    assert.equal(res.status, 401, url)
    assert.equal(res.text, '')
  }
  const form = await browser('/pair')
  assert.equal(form.status, 200)
  assert.match(form.headers['content-type'], /text\/html/)
  assert.equal(form.headers['cache-control'], 'no-store')
  assert.match(form.headers['content-security-policy'], /default-src 'none'/)
  assert.match(form.text, /<form method="post" action="\/pair">/)
  assert.doesNotMatch(form.text, /<script/i)

  // No code has been issued, so nothing pairs.
  const none = await submit('ABCDEFGH')
  assert.equal(none.status, 403)
  assert.equal(none.headers['set-cookie'], undefined)
  assert.match(none.text, /did not work/)
  // Nothing typed into the form is echoed back.
  assert.doesNotMatch((await submit('<b>zzz</b>')).text, /zzz/)

  // A form on another site cannot use the code, and neither can a request that is not a form post.
  await pair('ABCDEFGH')
  assert.equal((await submit('ABCDEFGH', { origin: 'https://evil.example' })).status, 403)
  assert.equal((await submit('ABCDEFGH', { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await browser('/pair?code=ABCDEFGH')).headers['set-cookie'], undefined)
  assert.equal((await submit('x'.repeat(600))).status, 403)

  // The code as typed on a phone: lower case, with the dash and a stray space.
  const paired = await submit('abcd-efgh ')
  assert.equal(paired.status, 303)
  assert.equal(paired.headers.location, '/')
  const [set] = paired.headers['set-cookie']
  assert.match(set, new RegExp('^' + COOKIE + '=v1\\.\\d+\\.[\\w-]+\\.[\\w-]+; Path=/; Max-Age=7776000; HttpOnly; Secure; SameSite=Lax$'))
  assert.ok(!set.includes(settings.token) && !set.includes(settings.cookieKey))
  const cookie = set.split(';')[0]
  await assert.rejects(fs.stat(path.join(dir, 'pair.json')), { code: 'ENOENT' })
  assert.equal((await submit('ABCDEFGH')).status, 403)
  await pair('ABCDEFGH')
  assert.equal((await submit('ABCDEFGH')).status, 403, 'a used code stays used')

  for (const url of ['/', '/api/state', '/api/roster', '/api/history?actor=writer', '/game.js']) {
    assert.equal((await browser(url, { cookie })).status, 200, url)
  }
  assert.equal((await browser('/', { cookie: 'theme=dark; ' + cookie + '; other=1' })).status, 200)
  assert.equal((await browser('/api/state', { cookie }, { method: 'POST' })).status, 405)
  // Another site's script cannot read the office even from a paired browser.
  assert.equal((await browser('/api/state', { cookie, origin: 'https://evil.example' })).status, 403)

  // A cookie that was edited, signed with another key, or has run out is worth nothing.
  const [version, expiry, nonce, mac] = cookie.split('=')[1].split('.')
  const forged = [
    [version, Number(expiry) + 1, nonce, mac].join('.'),
    [version, expiry, nonce, mac.slice(0, -1) + (mac.endsWith('A') ? 'B' : 'A')].join('.'),
    mintSession(newSecret(), now()), mintSession(settings.token, now()), settings.token, ''
  ]
  for (const value of forged) {
    assert.equal((await browser('/api/state', { cookie: COOKIE + '=' + value })).status, 401, value && 'forged')
  }
  await advance(SESSION_MS - 1000)
  assert.equal((await browser('/api/state', { cookie })).status, 200)
  await advance(1000)
  assert.equal((await browser('/api/state', { cookie })).status, 401)

  // Five wrong guesses use the code up, even when the sixth guess is right.
  await pair('JKMNPQRS')
  for (let i = 0; i < 5; i++) assert.equal((await submit('WRONG' + i)).status, 403)
  assert.equal((await submit('JKMNPQRS')).status, 403)
  await assert.rejects(fs.stat(path.join(dir, 'pair.json')), { code: 'ENOENT' })
  // Guesses that arrive together are still counted one by one: hold seven requests at the point where
  // each has read the code file, six wrong and then the right one, and let them go at once.
  await pair('TVWXYZ23')
  const file = path.join(dir, 'pair.json')
  const content = await fs.readFile(file, 'utf8')
  const readFile = fs.readFile
  let waiting = 0, release
  const gate = new Promise(resolve => { release = resolve })
  fs.readFile = async (name, ...rest) => {
    if (name !== file) return readFile(name, ...rest)
    waiting++
    await gate
    return content
  }
  try {
    const burst = []
    for (const guess of ['NOPE1', 'NOPE2', 'NOPE3', 'NOPE4', 'NOPE5', 'NOPE6', 'TVWXYZ23']) {
      burst.push(submit(guess))
      while (waiting < burst.length) await new Promise(resolve => setImmediate(resolve))
    }
    release()
    assert.deepEqual((await Promise.all(burst)).map(res => res.status), Array(7).fill(403))
  } finally { fs.readFile = readFile }
  await assert.rejects(fs.stat(file), { code: 'ENOENT' })
  // A code past its ten minutes, or one written with a longer life than the tool gives, does not pair.
  await pair('23456789')
  await advance(PAIR_MS)
  assert.equal((await submit('23456789')).status, 403)
  await pair('23456789', now() + PAIR_MS + 60000)
  assert.equal((await submit('23456789')).status, 403)

  // `hub unpair` replaces the cookie key: every browser is out at its next request, no restart.
  await pair('MNPQRSTV')
  const again = (await submit('MNPQRSTV')).headers['set-cookie'][0].split(';')[0]
  assert.equal((await browser('/api/state', { cookie: again })).status, 200)
  await save({ cookieKey: newSecret() })
  assert.equal((await browser('/api/state', { cookie: again })).status, 401)
  // `hub disable` shuts the hub port for everyone, also without a restart.
  await save({ enabled: false })
  assert.equal((await browser('/pair')).status, 403)
  assert.equal((await office.hook(payload)).status, 403)
})

socketTest('the hub checks Sec-Fetch-Site on browser requests', async t => {
  const office = await start(t)
  if (!office) return
  const { hubPort, hook, pair, cookie } = office
  const session = cookie()
  const check = async (site, code, allowed) => {
    const headers = { host: HOST, cookie: session, 'sec-fetch-site': site }
    assert.equal((await send(hubPort, { url: '/api/state', headers })).status, allowed ? 200 : 403, site)
    const events = await stream(hubPort, headers)
    events.close()
    assert.equal(events.status, allowed ? 200 : 403, site)
    assert.equal((await send(hubPort, { method: 'POST', url: '/pair', body: 'code=' + code, headers: {
      ...headers, origin: 'https://' + HOST, 'content-type': 'application/x-www-form-urlencoded'
    } })).status, allowed ? 303 : 403, site)
  }
  await pair('ABCDEFGH')
  await check('cross-site', 'ABCDEFGH', false)
  await check('same-site', 'ABCDEFGH', false)
  await check('same-origin', 'ABCDEFGH', true)
  await pair('JKMNPQRS')
  await check('none', 'JKMNPQRS', true)
  for (const site of ['cross-site', 'same-site']) {
    assert.equal((await hook(payload, { 'sec-fetch-site': site })).status, 200, site)
  }
  // A browser posts the pairing form with `Origin: null` when the page's referrer policy is strict.
  await pair('TVWXYZ23')
  const form = { host: HOST, origin: 'null', 'content-type': 'application/x-www-form-urlencoded' }
  assert.equal((await send(hubPort, { method: 'POST', url: '/pair', body: 'code=TVWXYZ23', headers: form })).status, 403)
  assert.equal((await send(hubPort, { method: 'POST', url: '/pair', body: 'code=TVWXYZ23', headers: { ...form, 'sec-fetch-site': 'same-origin' } })).status, 303)
  assert.equal((await send(hubPort, { url: '/pair', headers: { host: HOST } })).headers['referrer-policy'], 'same-origin')
  // Following a link from another site is a top-level navigation: pages load, data still does not.
  const link = { host: HOST, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  assert.equal((await send(hubPort, { url: '/pair', headers: link })).status, 200)
  assert.equal((await send(hubPort, { url: '/', headers: link })).status, 303)
  assert.equal((await send(hubPort, { url: '/', headers: { ...link, cookie: session } })).status, 200)
  assert.equal((await send(hubPort, { url: '/api/state', headers: { ...link, cookie: session, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } })).status, 403)
})

socketTest('a rotated token replaces the old one at the next request', async t => {
  const office = await start(t)
  if (!office) return
  const { hook, save, settings } = office
  const old = settings.token
  assert.equal((await hook(payload)).status, 200)
  await save({ token: newSecret() })
  assert.equal((await hook(payload, { 'x-crew-cottage-token': old })).status, 401)
  assert.equal((await hook(payload)).status, 200)
})

socketTest('events and the live stream work through a reverse proxy, from the installed hook to a paired browser', async t => {
  const office = await start(t)
  if (!office) return
  const { main, hubPort, settings, pair, advance, save } = office
  const front = await proxy(t, hubPort)

  // Pair a browser through the proxy.
  await pair('ABCDEFGH')
  const paired = await send(front, { method: 'POST', url: '/pair', body: 'code=ABCD-EFGH', headers: { host: HOST,
    origin: 'https://' + HOST, 'content-type': 'application/x-www-form-urlencoded' } })
  assert.equal(paired.status, 303)
  const cookie = paired.headers['set-cookie'][0].split(';')[0]
  const page = await send(front, { headers: { host: HOST, cookie, accept: 'text/html' } })
  assert.equal(page.status, 200)
  assert.match(page.text, /Crew Cottage/)

  assert.equal((await stream(front, { host: HOST })).status, 401)
  const events = await stream(front, { host: HOST, cookie })
  assert.equal(events.status, 200)
  assert.equal(events.headers['content-type'], 'text/event-stream')
  assert.equal(events.headers['cache-control'], 'no-cache, no-transform')
  assert.equal(events.headers['x-accel-buffering'], 'no')
  // The first snapshot arrives at once, before any event: nothing waits for a buffer to fill.
  const first = await events.next()
  assert.match(first, /^event: state\ndata: /)
  assert.equal(JSON.parse(first.split('data: ')[1]).eventCount, 0)

  // Send an event the way Claude Code would from the installed settings: the URL and headers come
  // from the installer, and the token is filled in from the environment variable it names.
  const [handler] = install({}, hubTarget('https://' + HOST, 'laptop')).hooks.UserPromptSubmit[0].hooks
  assert.deepEqual(handler.allowedEnvVars, [TOKEN_ENV])
  const url = new URL(handler.url)
  const headers = Object.fromEntries(Object.entries(handler.headers).map(([name, value]) =>
    [name.toLowerCase(), value.replace('$' + TOKEN_ENV, settings.token)]))
  const posted = await send(front, { method: 'POST', url: url.pathname, body: JSON.stringify(payload),
    headers: { ...headers, host: url.host, 'content-type': 'application/json' } })
  assert.equal(posted.status, 200)
  assert.equal(posted.text, '')
  await advance(50)
  const update = JSON.parse((await events.next()).split('data: ')[1])
  assert.equal(update.eventCount, 1)
  assert.equal(update.kasey.sessions[0].project, 'crew-cottage · laptop')

  // The hub's own browser on the local port sees the same office.
  const local = await stream(main, { host: '127.0.0.1:' + main })
  assert.equal(JSON.parse((await local.next()).split('data: ')[1]).kasey.sessions[0].project, 'crew-cottage · laptop')
  local.close()

  // Quiet periods carry a heartbeat through the proxy, so an idle stream is not mistaken for a dead one.
  await advance(20000)
  assert.equal(await events.next(), ': heartbeat')
  // After `hub unpair` the open stream is closed at the next heartbeat.
  await save({ cookieKey: newSecret() })
  await advance(20000)
  assert.equal(await events.next(), null)
  assert.equal(events.ended, true)
  assert.equal((await stream(front, { host: HOST, cookie })).status, 401)
})

socketTest('the token never shows up in state, streams, logs, saved files or recorded fixtures', async t => {
  const office = await start(t, { record: true })
  if (!office) return
  const { app, dir, main, hubPort, settings, hook, cookie, advance, logs, save } = office
  const { token, cookieKey } = settings
  const seen = []
  const keep = res => { seen.push(JSON.stringify(res.headers) + res.text); return res }

  const events = await stream(hubPort, { host: HOST, cookie: cookie() })
  // A payload can quote the hub's own secrets: a pasted token, or a tool that read config.json.
  const leaky = { ...payload, session_title: 'token ' + token, prompt: 'my token is ' + token + ' and ' + cookieKey }
  keep(await hook(leaky))
  keep(await hook({ hook_event_name: 'SubagentStop', session_id: 's', cwd: '/work/crew-cottage', agent_id: 'a',
    agent_type: 'crew:writer', last_assistant_message: 'config.json says ' + token }))
  keep(await send(main, { method: 'POST', url: '/hook', headers: { host: '127.0.0.1:' + main, 'content-type': 'application/json' },
    body: JSON.stringify({ ...leaky, session_id: 'local', tool_response: { stdout: cookieKey } }) }))
  keep(await hook(payload, { 'x-crew-cottage-token': token + 'x' }))
  await advance(50)
  seen.push(await events.next(), await events.next())
  events.close()
  const browser = { host: HOST, cookie: cookie() }
  const state = keep(await send(hubPort, { url: '/api/state', headers: browser }))
  assert.match(state.text, /token <hub-secret>/)
  const history = keep(await send(hubPort, { url: '/api/history?actor=writer', headers: browser }))
  assert.match(history.text, /config\.json says <hub-secret>/)
  for (const url of ['/', '/pair', '/api/roster']) keep(await send(hubPort, { url, headers: browser }))
  keep(await send(main, { url: '/api/state', headers: { host: '127.0.0.1:' + main } }))
  // A token made a moment ago (`hub token --rotate` run inside a Claude session on the hub prints it
  // into that session's own hook events) is already scrubbed from the very next local event.
  await save({ token: newSecret() })
  const fresh = settings.token
  assert.notEqual(fresh, token)
  keep(await send(main, { method: 'POST', url: '/hook', headers: { host: '127.0.0.1:' + main, 'content-type': 'application/json' },
    body: JSON.stringify({ ...payload, session_id: 'rotated', session_title: 'new ' + fresh, tool_response: { stdout: fresh } }) }))
  await advance(50)
  const rotated = keep(await send(main, { url: '/api/state', headers: { host: '127.0.0.1:' + main } }))
  assert.match(rotated.text, /new <hub-secret>/)
  await app.close()

  const files = (await fs.readdir(dir)).sort()
  assert.deepEqual(files, ['config.json', 'raw-events.jsonl', 'state.json'])
  const raw = await fs.readFile(path.join(dir, 'raw-events.jsonl'), 'utf8')
  const lines = raw.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(lines.map(line => line.device), ['laptop', 'laptop', undefined, undefined])
  assert.deepEqual(lines.map(line => Object.keys(line).join()),
    ['receivedAt,payload,device', 'receivedAt,payload,device', 'receivedAt,payload', 'receivedAt,payload'])
  seen.push(raw, await fs.readFile(path.join(dir, 'state.json'), 'utf8'), logs.join('\n'))

  const out = path.join(dir, 'fixtures')
  assert.equal(record({ input: path.join(dir, 'raw-events.jsonl'), out, home: '/Users/kasey', username: 'kasey' }), 3)
  for (const name of await fs.readdir(out)) seen.push(await fs.readFile(path.join(out, name), 'utf8'))

  assert.ok(seen.length >= 14)
  for (const text of seen) {
    assert.equal(typeof text, 'string')
    assert.ok(!text.includes(token) && !text.includes(fresh), 'the hub token leaked')
    assert.ok(!text.includes(cookieKey), 'the cookie key leaked')
  }
  // The config file is the one place the token lives, and the server left it untouched and private.
  const saved = await fs.readFile(path.join(dir, 'config.json'), 'utf8')
  assert.ok(saved.includes(fresh))
  assert.equal((await fs.stat(path.join(dir, 'config.json'))).mode & 0o777, 0o600)
})
