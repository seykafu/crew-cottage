const http = require('node:http')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createState } = require('./lib/state')
const { createHub } = require('./lib/hub')
const roster = require('./lib/roster')

const root = path.join(__dirname, 'public')
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.webmanifest': 'application/manifest+json'
}

function json(res, value) {
  res.writeHead(200, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(value))
}

async function serveFile(url, res) {
  try {
    const name = decodeURIComponent(url)
    const file = path.resolve(root, name === '/' ? 'index.html' : '.' + name)
    if (!file.startsWith(root + path.sep) || !(await fs.realpath(file)).startsWith(root + path.sep)) {
      return res.writeHead(403).end()
    }
    const data = await fs.readFile(file)
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' })
    res.end(data)
  } catch {
    res.writeHead(404).end()
  }
}

function createServer(options = {}) {
  const port = options.port ?? Number(process.env.CREW_COTTAGE_PORT || 4517)
  const home = options.userHome || os.homedir()
  const dir = options.dir || options.home || process.env.CREW_COTTAGE_HOME || path.join(home, '.crew-cottage')
  const timers = options.timers || { setTimeout, clearTimeout, setInterval, clearInterval }
  const state = createState({ home, dir, now: options.now || Date.now, timers, fs, record: options.record })
  const hub = createHub({ fs, dir, now: options.now || Date.now })
  const clients = new Set()
  const message = () => 'event: state\ndata: ' + JSON.stringify(state.snapshot()) + '\n\n'
  state.onChange(() => {
    const update = message()
    for (const client of clients) client.write(update)
  })

  // `alive` is only passed for a browser that came through the hub listener.
  function subscribe(res, alive) {
    let blocked = false, pending = null, timeout
    function write(frame) {
      if (blocked) {
        pending = frame
        return
      }
      if (res.write(frame) === false) {
        blocked = true
        timeout = timers.setTimeout(() => res.destroy(), 60000)
      }
    }
    const client = { write, end: () => blocked ? res.destroy() : res.end() }
    clients.add(client)
    const beat = () => {
      if (!blocked) write(': heartbeat\n\n')
    }
    const heartbeat = timers.setInterval(!alive ? beat : () => {
      const drop = () => res.destroy()
      return alive().then(ok => ok ? beat() : drop(), drop)
    }, 20000)
    res.on('drain', () => {
      timers.clearTimeout(timeout)
      blocked = false
      const frame = pending
      pending = null
      if (frame) write(frame)
    })
    res.on('close', () => {
      timers.clearInterval(heartbeat)
      timers.clearTimeout(timeout)
      clients.delete(client)
    })
    write(message())
  }

  // `device` is only passed for a post that came through the hub listener.
  function hook(req, res, device) {
    function acknowledge() {
      if (!res.writableEnded) res.writeHead(200, { 'Content-Length': 0 }).end()
    }
    if (req.headers.origin !== undefined) {
      req.resume()
      return res.writeHead(403, { 'Content-Length': 0 }).end()
    }
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      req.resume()
      return acknowledge()
    }
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size <= 1024 * 1024) chunks.push(chunk)
      else acknowledge()
    })
    function receive() {
      if (res.writableEnded) return
      const body = hub.scrub(Buffer.concat(chunks).toString())
      let payload
      try {
        payload = JSON.parse(body)
      } catch {
        return acknowledge()
      }
      const applied = state.applyEvent(payload, device)
      if (payload?.hook_event_name !== 'PreToolUse' || payload.tool_name !== 'Bash') return acknowledge()
      // A resume can truncate a previous result as soon as we acknowledge.
      const timeout = timers.setTimeout(acknowledge, 300)
      function finish() {
        timers.clearTimeout(timeout)
        acknowledge()
      }
      applied.then(finish, finish)
    }
    // With a config.json on disk, look for a token made a moment ago before scrubbing with the old one.
    // With none (the default install) nothing is read and the event is handled in the same tick as before.
    req.on('end', () => hub.configured ? hub.load().then(receive) : receive())
  }

  function route(req, res, url, alive) {
    if (req.method !== 'GET') return res.writeHead(405).end()
    if (url === '/api/state') return json(res, state.snapshot())
    if (url === '/api/history') {
      const params = new URLSearchParams(req.url.slice(url.length))
      return json(res, state.history(params.get('actor') || ''))
    }
    if (url === '/api/roster') return json(res, roster)
    if (url === '/events') {
      // Behind the proxy, also ask every hop not to compress or hold back the stream.
      res.writeHead(200, alive
        ? { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' }
        : { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      return subscribe(res, alive)
    }
    serveFile(url, res)
  }

  // Headers only a reverse proxy adds. The main port is for this computer alone.
  const proxied = headers => Object.keys(headers).some(name =>
    /^(?:forwarded|x-forwarded-(?:for|host|proto)|tailscale-.*)$/.test(name))

  const server = http.createServer((req, res) => {
    const port = req.socket.localPort
    // Refuse proxy traffic on the main port even when it carries a valid local Host.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host) ||
        proxied(req.headers)) {
      req.resume()
      return res.writeHead(403, { 'Content-Length': 0 }).end()
    }
    const url = req.url.split('?')[0]
    if (req.method === 'POST' && url === '/hook') return hook(req, res)
    route(req, res, url)
  })

  // Hub mode: a second loopback listener for `tailscale serve` to proxy to. Because it has its own
  // port, "came from another device" is a fact about the socket, not a guess from request headers.
  // `file` serves one of the few static files the gate lets an unpaired browser have (the list is in
  // lib/hub.js): it can reach nothing but a file under public/.
  const hubServer = http.createServer((req, res) => {
    hub.handle(req, res, { hook, route, file: (url, res) => serveFile(url, res) }).catch(() => res.destroy())
  })
  // The proxy reuses its connections to this port. Node's default closes an idle one after 5 s, and a
  // hook post that lands on a connection being closed is lost (the proxy cannot replay a POST). Outlast
  // the proxy's own idle timeout (90 s by default in Go) so the proxy is always the side that closes.
  hubServer.keepAliveTimeout = 120000

  return {
    server,
    hubServer,
    async listen() {
      await state.init()
      const address = await new Promise((resolve, reject) => {
        const failed = error => state.close().then(() => reject(error), reject)
        server.once('error', failed)
        server.listen(port, '127.0.0.1', () => {
          server.off('error', failed)
          resolve(server.address())
        })
      })
      const config = await hub.load()
      if (config) await new Promise(ready => {
        const unavailable = error => {
          console.error(`Crew Cottage: hub port is unavailable (${error.code}). Hub mode is off.`)
          ready()
        }
        hubServer.once('error', unavailable)
        hubServer.listen(options.hubPort ?? config.port, '127.0.0.1', () => {
          hubServer.off('error', unavailable)
          ready()
        })
      })
      return address
    },
    // The hub's public names and its loopback port, or null when hub mode is off.
    hubAddress: () => hubServer.listening && hub.active
      ? { hosts: hub.active.hosts, port: hubServer.address().port } : null,
    async close() {
      for (const client of clients) client.end()
      await new Promise(resolve => {
        server.close(resolve)
        server.closeIdleConnections?.()
      })
      if (hubServer.listening) await new Promise(resolve => {
        hubServer.close(resolve)
        hubServer.closeIdleConnections?.()
      })
      await state.close()
    }
  }
}

if (require.main === module) {
  const app = createServer()
  app.listen().then(({ address, port }) => {
    const shutdown = () => app.close().catch(error => {
      console.error(error.message)
      process.exitCode = 1
    })
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
    console.log(`Crew Cottage at http://${address}:${port}`)
    const published = app.hubAddress()
    if (published) {
      console.log(`Hub mode on: https://${published.hosts[0]} for your tailnet, once you run ` +
        `"tailscale serve --bg ${published.port}"`)
    }
  })
}

module.exports = { createServer }
