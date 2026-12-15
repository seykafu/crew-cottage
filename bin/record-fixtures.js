const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { parseOptions } = require('../lib/cli')
const { createRedactor, hasSecret } = require('../lib/redact')

function record({ input, out, max = Infinity, home, username }) {
  const redact = createRedactor({ home, username })
  const sessions = new Map()
  let seen = 0
  for (const line of fs.readFileSync(input, 'utf8').split('\n')) {
    if (!line.trim()) continue
    if (seen++ >= max) break
    const raw = JSON.parse(line)
    const at = Date.parse(raw.receivedAt)
    if (!Number.isFinite(at)) throw new Error('Invalid timestamp')
    const payload = redact(raw.payload)
    const sid = payload?.session_id
    if (typeof sid !== 'string') continue
    if (!sessions.has(sid)) sessions.set(sid, { start: at, lines: [] })
    const { start, lines } = sessions.get(sid)
    lines.push(JSON.stringify({ at: at - start, payload }))
  }
  const forbidden = [home, username, path.basename(home)].filter(Boolean)
  function verify(value) {
    if (typeof value === 'string' && (forbidden.some(s => value.includes(s)) || hasSecret(value))) {
      throw new Error('Fixture failed privacy check')
    }
    if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        verify(key)
        verify(item)
      }
    }
  }
  fs.mkdirSync(out, { recursive: true, mode: 0o700 })
  const files = []
  let number = 1
  try {
    for (const { lines } of sessions.values()) {
      let file, fd
      while (fd === undefined) {
        file = path.join(out, 'recorded-' + number++ + '.jsonl')
        try { fd = fs.openSync(file, 'wx', 0o600) }
        catch (error) { if (error.code !== 'EEXIST') throw error }
      }
      files.push(file)
      try { fs.writeFileSync(fd, lines.join('\n') + '\n') } finally { fs.closeSync(fd) }
    }
    for (const file of files) {
      for (const line of fs.readFileSync(file, 'utf8').trim().split('\n')) verify(JSON.parse(line))
    }
  } catch (error) {
    for (const file of files) fs.rmSync(file, { force: true })
    throw error
  }
  return files.length
}

if (require.main === module) {
  try {
    const { values, positionals } = parseOptions(['in', 'out', 'max'])
    if (positionals.length) throw new Error('Unexpected positional argument')
    const home = os.homedir()
    const dir = process.env.CREW_COTTAGE_HOME || path.join(home, '.crew-cottage')
    if (values.max !== undefined && !/^\d+$/.test(values.max)) throw new Error('Expected --max N')
    const count = record({
      home, username: os.userInfo().username, input: values.in || path.join(dir, 'raw-events.jsonl'),
      out: values.out || path.join(__dirname, '../test/fixtures/recorded'),
      max: values.max === undefined ? Infinity : Number(values.max)
    })
    console.log('Wrote ' + count + ' session fixtures')
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid JSON in recording' : error.message)
    process.exitCode = 1
  }
}

module.exports = { record }
