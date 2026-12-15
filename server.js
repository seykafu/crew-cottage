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
  const home = options.home || process.env.CREW_COTTAGE_HOME || path.join(os.homedir(), '.crew-cottage')
  const state = createState()
  const clients = new Set()
  const message = () => 'event: state\ndata: ' + JSON.stringify(state.snapshot()) + '\n\n'
  let writes = Promise.resolve()

  function hook(req, res) {
    function acknowledge() {
      if (!res.writableEnded) res.writeHead(200, { 'Content-Length': 0 }).end()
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
      const line = '{"receivedAt":"' + new Date().toISOString() + '","payload":' +
        body.replace(/[\r\n]/g, '') + '}\n'
      // Queue whole lines in arrival order, even for concurrent hooks.
      writes = writes.then(async () => {
        await fs.mkdir(home, { recursive: true })
        await fs.appendFile(path.join(home, 'raw-events.jsonl'), line)
      }).catch(error => console.error('Event log:', error.message))
      state.applyEvent(payload)
      // Normally acknowledge after the append, but never wait on a slow disk.
      const timer = setTimeout(acknowledge, 50)
      writes.then(() => {
        clearTimeout(timer)
        acknowledge()
      })
      const update = message()
      for (const client of clients) client.write(update)
    })
  }

  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0]
    if (req.method === 'POST' && url === '/hook') return hook(req, res)
    if (req.method !== 'GET') return res.writeHead(405).end()
    if (url === '/api/state') return json(res, state.snapshot())
    if (url === '/api/roster') return json(res, roster)
    if (url === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      clients.add(res)
      res.write(message())
      const timer = setInterval(() => res.write(': heartbeat\n\n'), 20000)
      res.on('close', () => {
        clearInterval(timer)
        clients.delete(res)
      })
      return
    }
    serveFile(url, res)
  })

  return {
    server,
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, '127.0.0.1', () => {
          server.off('error', reject)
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
      await writes
    }
  }
}

if (require.main === module) {
  createServer().listen().then(({ address, port }) => {
    console.log(`Crew Cottage at http://${address}:${port}`)
  })
}

module.exports = { createServer }
