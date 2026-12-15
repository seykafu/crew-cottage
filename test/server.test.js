const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createServer } = require('../server')

test('local cottage server', async t => {
  const home = await fs.mkdtemp(path.join(__dirname, 'events-'))
  const previous = process.env.CREW_COTTAGE_HOME
  process.env.CREW_COTTAGE_HOME = home
  const app = createServer({ port: 0 })
  if (previous === undefined) delete process.env.CREW_COTTAGE_HOME
  else process.env.CREW_COTTAGE_HOME = previous
  t.after(async () => {
    if (app.server.listening) await app.close()
    await fs.rm(home, { recursive: true, force: true })
  })
  await app.listen()
  const { address, port } = app.server.address()
  assert.equal(address, '127.0.0.1')
  const base = 'http://' + address + ':' + port
  const page = await fetch(base)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type'), /text\/html/)
  assert.match(await page.text(), /Crew Cottage/)
  for (const url of ['/../server.js', '/%2e%2e/server.js']) {
    // Pass the raw path to prevent client-side URL normalization.
    const status = await new Promise((resolve, reject) => {
      http.get({ host: address, port, path: url }, res => {
        res.resume()
        resolve(res.statusCode)
      }).on('error', reject)
    })
    assert.equal(status, 403)
  }
  const events = (await fetch(base + '/events')).body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  async function nextState() {
    while (!buffer.includes('\n\n')) {
      const { value, done } = await events.read()
      assert.equal(done, false)
      buffer += decoder.decode(value, { stream: true })
    }
    const frame = buffer.slice(0, buffer.indexOf('\n\n'))
    buffer = buffer.slice(frame.length + 2)
    assert.match(frame, /^event: state\ndata: /)
    return JSON.parse(frame.split('data: ')[1])
  }
  assert.equal((await nextState()).eventCount, 0)
  const post = async body => {
    const response = await fetch(base + '/hook', { method: 'POST', body })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-length'), '0')
    assert.equal(await response.text(), '')
  }
  const payload = { hook_event_name: 'Start', cwd: '/work/project' }
  await post(JSON.stringify(payload, null, 2))
  assert.equal((await nextState()).lastEvent.cwdName, 'project')
  await events.cancel()
  await post('{')
  await post(JSON.stringify('x'.repeat(1024 * 1024)))
  assert.equal((await (await fetch(base + '/api/state')).json()).eventCount, 1)
  await app.close()
  const log = await fs.readFile(path.join(home, 'raw-events.jsonl'), 'utf8')
  assert.equal(log.trim().split('\n').length, 1)
  assert.deepEqual(JSON.parse(log).payload, payload)
})
