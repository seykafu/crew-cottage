// The gate in front of the hub listener: the second loopback port that `tailscale serve` proxies to.
// Every request that reaches that port came through the proxy (or from a local process pretending to),
// so every one of them is checked here. Nothing on the main port goes through this file.
const path = require('node:path')
const { DEVICE_RE } = require('./constants')
const {
  CONFIG_FILE, PAIR_FILE, COOKIE, SESSION_MS, PAIR_MS, PAIR_TRIES, parseHub, same, mintSession, validSession,
  codeHash, allowedHost
} = require('./hub-config')

// What an unpaired browser may fetch, besides /pair: the home-screen app's manifest and icons, and nothing
// else. iOS fetches the touch icon (and browsers the manifest) without the page's cookies, and a home-screen
// app starts with a cookie jar of its own, so these have to be readable before pairing. They are fixed files
// from the repository with nothing of the owner's in them: a name, two colours and a picture of the cat.
// Every earlier check of the gate still runs for them (hub on, no Funnel, Host, https, login, cross-site,
// Origin); only the session cookie is not asked for, and only for a GET of exactly one of these paths.
const OPEN_PATHS = Object.freeze([
  '/manifest.webmanifest', '/icons/apple-touch-icon.png', '/icons/icon-192.png', '/icons/icon-512.png',
  '/icons/icon-maskable-512.png'
])

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  // The page may load the hub's own manifest and icon (OPEN_PATHS) and nothing else: no script at all.
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; form-action 'self'; " +
    "frame-ancestors 'none'; base-uri 'none'"
}
// Static text only: nothing a visitor sends is ever written into this page.
// Opened from the home screen it is the app's first screen, so it carries the same app tags as the office
// page, keeps clear of the notch and the home indicator, and takes the office's dark colours there (the
// app's status bar is drawn over the page, in white). The `.app` words show only in that mode.
const pairPage = failed => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#172b2b" media="(display-mode: standalone)">
<meta name="theme-color" content="#f6efe2">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Crew Cottage">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" type="image/png" href="/icons/icon-192.png">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<title>Crew Cottage: pair this browser</title>
<style>
  html { background: #f6efe2; color: #2b2118; }
  body { margin: 0; font: 18px/1.5 system-ui, sans-serif; }
  main {
    max-width: 26rem; margin: 0 auto;
    padding: calc(2rem + env(safe-area-inset-top, 0px)) calc(1.25rem + env(safe-area-inset-right, 0px))
      calc(2rem + env(safe-area-inset-bottom, 0px)) calc(1.25rem + env(safe-area-inset-left, 0px));
  }
  h1 { font-size: 1.5rem; }
  label { display: block; font-weight: 600; margin-top: 1.5rem; }
  input, button { font: inherit; box-sizing: border-box; width: 100%; padding: .75rem; margin-top: .5rem; border-radius: .5rem; }
  input { border: 2px solid #2b2118; letter-spacing: .15em; text-transform: uppercase; background: #fff; color: #2b2118; }
  button { border: 0; background: #2b2118; color: #fff; font-weight: 600; }
  code { background: #e9dcc5; padding: .1em .3em; border-radius: .25rem; white-space: nowrap; }
  [role=alert] { color: #8a1c1c; font-weight: 600; }
  .app { display: none; }
  @media (display-mode: standalone) {
    html { background: #172b2b; color: #ffeac4; }
    input { border-color: #ffc375; }
    button { background: #ffc375; color: #172b2b; }
    code { background: #243d3b; }
    [role=alert] { color: #ffb09b; }
    .tab { display: none; }
    p.app { display: block; }
    span.app { display: inline; }
  }
</style>
<main>
  <h1>Crew Cottage</h1>
  <p class="tab">This browser is not paired with the office yet.</p>
  <p class="app">This app is not paired with the office yet. It keeps its own pairing, apart from the browser you added it from, so it needs a code of its own.</p>
  <p>On the hub computer, run <code>npm run hub -- pair</code> and type the code it prints.</p>
  ${failed ? '<p role="alert">That code did not work. Codes last 10 minutes and work once. Run the command again for a new one.</p>' : ''}
  <form method="post" action="/pair">
    <label for="code">Pairing code</label>
    <input id="code" name="code" required autofocus maxlength="16" autocomplete="one-time-code"
      autocapitalize="characters" autocorrect="off" spellcheck="false">
    <button>Pair this <span class="tab">browser</span><span class="app">app</span></button>
  </form>
</main>
</html>
`

function cookieOf(header) {
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim()
  }
  return ''
}

function readBody(req, limit) {
  return new Promise(resolve => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size <= limit) chunks.push(chunk)
    })
    req.on('end', () => resolve(size <= limit ? Buffer.concat(chunks).toString() : null))
    req.on('error', () => resolve(null))
  })
}

function createHub({ fs, dir, now }) {
  const configFile = path.join(dir, CONFIG_FILE)
  const pairFile = path.join(dir, PAIR_FILE)
  let current = null, secrets = [], signature = null, warned = ''
  let failed = { hash: '', count: 0 }, spent = '', queue = Promise.resolve()

  function off(reason) {
    if (reason && reason !== warned) console.error('Crew Cottage: ' + reason + ' Hub mode is off.')
    warned = reason
    current = null
  }

  // Re-read config.json when it changes, so a new token, `hub unpair` and `hub disable` apply to the
  // very next request without a restart.
  async function read() {
    let stat
    try { stat = await fs.stat(configFile) } catch {
      signature = null
      secrets = []
      return current = null
    }
    const next = [stat.ino, stat.size, stat.mtimeMs, stat.mode].join(':')
    if (next === signature) return current
    try {
      const parsed = parseHub(await fs.readFile(configFile, 'utf8'))
      secrets = parsed.secrets
      if (parsed.invalid) off('config.json has an invalid hub section.')
      else if (parsed.hub && process.platform !== 'win32' && (stat.mode & 0o077)) {
        off('config.json holds the hub token and must not be readable by others (chmod 600).')
      } else {
        warned = ''
        current = parsed.hub
      }
      signature = next
    } catch {
      signature = null
      current = null
    }
    return current
  }

  // One check at a time, in call order: requests leave the gate in the order they reached it, so two
  // hook events from one session are not swapped by a slow stat.
  const load = () => (queue = queue.then(read, read))

  // A hook payload can quote the hub's own secrets (a tool that read config.json, a pasted token).
  // Strip them before the payload is parsed, recorded or reduced.
  function scrub(text) {
    for (const secret of secrets) {
      if (text.includes(secret)) text = text.split(secret).join('<hub-secret>')
    }
    return text
  }

  // One code, one use, five wrong guesses. Everything after the read is synchronous, so guesses that
  // arrive together still count one at a time.
  async function redeem(code) {
    let record
    try { record = JSON.parse(await fs.readFile(pairFile, 'utf8')) } catch { return false }
    const hash = record?.hash
    const expires = record?.expiresAt
    const live = typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash) && hash !== spent &&
      Number.isFinite(expires) && expires > now() && expires <= now() + PAIR_MS &&
      !(failed.hash === hash && failed.count >= PAIR_TRIES)
    const ok = live && same(codeHash(code), hash)
    if (ok) spent = hash
    else if (live) failed = { hash, count: failed.hash === hash ? failed.count + 1 : 1 }
    if (ok || !live || failed.count >= PAIR_TRIES) await fs.rm(pairFile, { force: true }).catch(() => {})
    return ok
  }

  async function pair(req, res, deny) {
    if (req.method === 'GET') return res.writeHead(200, PAGE_HEADERS).end(pairPage(false))
    if (req.method !== 'POST') return deny(405)
    if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return deny(415)
    const body = await readBody(req, 512)
    if (body !== null && await redeem(new URLSearchParams(body).get('code'))) {
      const hub = await load()
      if (!hub) return deny(403)
      return res.writeHead(303, {
        Location: '/', 'Content-Length': 0, 'Cache-Control': 'no-store',
        'Set-Cookie': `${COOKIE}=${mintSession(hub.cookieKey, now())}; Path=/; Max-Age=${SESSION_MS / 1000}; HttpOnly; Secure; SameSite=Lax`
      }).end()
    }
    res.writeHead(403, PAGE_HEADERS).end(pairPage(true))
  }

  // app.hook(req, res, device) takes an authenticated hook post from another computer.
  // app.route(req, res, url, alive) serves the office to a paired browser; `alive` re-checks the
  // pairing so a long-lived event stream ends after `hub unpair`.
  // app.file(url, res) serves one of OPEN_PATHS, the static files an unpaired browser may have.
  async function handle(req, res, app) {
    const headers = req.headers
    function deny(status, extra, why) {
      if (why) console.error(`Crew Cottage hub: refused ${req.method} ${String(req.url).split('?')[0].slice(0, 40)} (${status}: ${why})`)
      req.resume()
      res.writeHead(status, { 'Content-Length': 0, ...extra }).end()
    }
    const hub = await load()
    // Funnel is the public-internet side of Tailscale. The office is never meant to be reachable there.
    if (!hub || headers['tailscale-funnel-request'] !== undefined) return deny(403, null, hub ? 'funnel request' : 'hub mode off')
    const host = allowedHost(headers.host, hub.hosts)
    if (!host) return deny(403, null, 'host not allowed')
    if (headers['x-forwarded-proto'] !== undefined && headers['x-forwarded-proto'] !== 'https') return deny(403, null, 'not https')
    if (hub.logins.length && !hub.logins.includes(String(headers['tailscale-user-login'] ?? '').toLowerCase())) {
      return deny(403, null, 'tailscale login not allowed')
    }
    const url = req.url.split('?')[0]
    if (req.method === 'POST' && url === '/hook') {
      if (headers.origin !== undefined) return deny(403, null, 'hook post with an origin')
      if (!same(headers['x-crew-cottage-token'] ?? '', hub.token)) return deny(401, null, 'hook token missing or wrong')
      const device = headers['x-crew-cottage-device']
      return app.hook(req, res, typeof device === 'string' && DEVICE_RE.test(device) ? device : 'remote')
    }
    // Another site may not read or post here, but following a link to a page (from a chat app, a note,
    // another site) is an ordinary top-level navigation and must still reach the office or /pair.
    const fetchSite = headers['sec-fetch-site']
    const followedLink = req.method === 'GET' && headers['sec-fetch-mode'] === 'navigate' &&
      headers['sec-fetch-dest'] === 'document'
    if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none' && !followedLink) {
      return deny(403, null, 'cross-site request')
    }
    // A browser sends Origin on every form post. Only the hub's own pages may post or read here.
    // (A page with a no-referrer policy posts its own form with `Origin: null`; the browser's
    // Sec-Fetch-Site still says where it really came from.)
    const ownForm = headers.origin === 'null' && fetchSite === 'same-origin' && url === '/pair'
    if (headers.origin !== undefined && headers.origin !== 'https://' + host && !ownForm) {
      return deny(403, null, 'origin not allowed')
    }
    if (req.method === 'GET' && OPEN_PATHS.includes(url)) return app.file(url, res)
    const cookie = cookieOf(headers.cookie)
    const paired = validSession(hub.cookieKey, cookie, now())
    if (url === '/pair') {
      // Already paired (the home-screen app was added from this page, or an old link was followed):
      // there is nothing to type, so go on in.
      if (req.method === 'GET' && paired) return deny(303, { Location: '/', 'Cache-Control': 'no-store' })
      return pair(req, res, deny)
    }
    if (!paired) {
      const page = req.method === 'GET' && (url === '/' || /\btext\/html\b/i.test(headers.accept || ''))
      return page ? deny(303, { Location: '/pair', 'Cache-Control': 'no-store' }) : deny(401)
    }
    app.route(req, res, url, async () => {
      const fresh = await load()
      return !!fresh && validSession(fresh.cookieKey, cookie, now())
    })
  }

  return {
    load, scrub, handle,
    get active() { return current },
    // True once a config.json has been seen, whether or not hub mode is on in it.
    get configured() { return signature !== null }
  }
}

module.exports = { createHub, OPEN_PATHS }
