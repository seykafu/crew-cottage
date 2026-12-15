const http = require('node:http')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createState } = require('./lib/state')
const roster = require('./lib/roster')

const root = path.join(__dirname, 'public')
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg'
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
  const clients = new Set()
  const message = () => 'event: state\ndata: ' + JSON.stringify(state.snapshot()) + '\n\n'
  state.onChange(() => {
    const update = message()
    for (const client of clients) client.write(update)
  })

  function subscribe(res) {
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
    const heartbeat = timers.setInterval(() => {
      if (!blocked) write(': heartbeat\n\n')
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

  function hook(req, res) {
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
    req.on('end', () => {
      if (res.writableEnded) return
      const body = Buffer.concat(chunks).toString()
      let payload
      try {
        payload = JSON.parse(body)
      } catch {
        return acknowledge()
      }
      const applied = state.applyEvent(payload)
      if (payload?.hook_event_name !== 'PreToolUse' || payload.tool_name !== 'Bash') return acknowledge()
      // A resume can truncate a previous result as soon as we acknowledge.
      const timeout = timers.setTimeout(acknowledge, 300)
      function finish() {
        timers.clearTimeout(timeout)
        acknowledge()
      }
      applied.then(finish, finish)
    })
  }

  const server = http.createServer((req, res) => {
    const port = req.socket.localPort
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) {
      req.resume()
      return res.writeHead(403, { 'Content-Length': 0 }).end()
    }
    const url = req.url.split('?')[0]
    if (req.method === 'POST' && url === '/hook') return hook(req, res)
    if (req.method !== 'GET') return res.writeHead(405).end()
    if (url === '/api/state') return json(res, state.snapshot())
    if (url === '/api/history') {
      const params = new URLSearchParams(req.url.slice(url.length))
      return json(res, state.history(params.get('actor') || ''))
    }
    if (url === '/api/roster') return json(res, roster)
    if (url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      return subscribe(res)
    }
    serveFile(url, res)
  })

  return {
    server,
    async listen() {
      await state.init()
      return new Promise((resolve, reject) => {
        const failed = error => state.close().then(() => reject(error), reject)
        server.once('error', failed)
        server.listen(port, '127.0.0.1', () => {
          server.off('error', failed)
          resolve(server.address())
        })
      })
    },
    async close() {
      for (const client of clients) client.end()
      await new Promise(resolve => {
        server.close(resolve)
        server.closeIdleConnections?.()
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
  })
}

module.exports = { createServer }
