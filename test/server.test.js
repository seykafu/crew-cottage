const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createServer } = require('../server')

test('local cottage server', async t => {
  const home = await fs.mkdtemp(path.join(__dirname, 'events-'))
  const { now, timers, advance, jobs } = require('./helpers/clock').clock()
  const app = createServer({ port: 0, userHome: '/home/user', dir: home, now, timers, record: false })
  t.after(async () => {
    if (app.server.listening) await app.close()
    await fs.rm(home, { recursive: true, force: true })
  })
  try { await app.listen() } catch (error) {
    if (error.code === 'EPERM' && error.syscall === 'listen') return t.skip('Sandbox denied loopback listen')
    throw error
  }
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
  const post = async (body, type = 'application/json') => {
    const response = await fetch(base + '/hook', { method: 'POST', body, headers: { 'content-type': type } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-length'), '0')
    assert.equal(await response.text(), '')
  }
  const payload = { hook_event_name: 'UserPromptSubmit', session_id: 's', cwd: '/work/project' }
  await post(JSON.stringify(payload, null, 2), 'application/json; charset=utf-8')
  await advance(50)
  const snapshot = await nextState()
  assert.equal(snapshot.seq, 1)
  assert.equal(snapshot.kasey.sessions[0].project, 'project')
  await events.cancel()
  await post('{')
  await post(JSON.stringify(payload), 'text/plain')
  await post(JSON.stringify({ ...payload, prompt: 'x'.repeat(1024 * 1024) }))
  const denied = await fetch(base + '/hook', { method: 'POST', body: JSON.stringify(payload),
    headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' } })
  assert.equal(denied.status, 403)
  assert.equal(await denied.text(), '')
  for (const route of ['/api/state','/hook','/events']) {
    const status = await new Promise((resolve,reject) => {
      http.get({ host: address, port, path: route, headers: { Host: 'foreign' } }, res => {
        res.resume()
        resolve(res.statusCode)
      }).on('error',reject)
    })
    assert.equal(status, 403)
  }
  const get = async route => (await fetch(base + route)).json()
  assert.equal((await get('/api/state')).eventCount, 1)
  await post(JSON.stringify({ ...payload, hook_event_name: 'SubagentStop', agent_type: 'crew:writer',
    agent_id: 'a', last_assistant_message: 'done' }))
  assert.equal((await get('/api/history?actor=writer')).entries[0].output, 'done')
  assert.deepEqual(await get('/api/history?actor=constructor'), { actor: 'constructor', entries: [] })
  assert.equal((await get('/api/roster'))[0].id, 'kasey')
  await app.close()
  assert.equal(jobs.size, 0)
  assert.deepEqual(await fs.readdir(home), ['state.json'])
  const saved = JSON.parse(await fs.readFile(path.join(home, 'state.json'), 'utf8'))
  assert.equal(saved.state.eventCount, 2)
})

test('in-process hook, history, SSE and shutdown', async t => {
  const { EventEmitter } = require('node:events')
  const { Readable } = require('node:stream')
  const dir = await fs.mkdtemp(path.join(__dirname, 'events-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const { now, timers, advance, jobs } = require('./helpers/clock').clock()
  const app = createServer({ dir, userHome:'/home/user', now, timers, record:true })
  app.server.listen = (port, host, ready) => ready()
  await app.listen()
  async function request(url, body, headers = {}) {
    const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), {
      method:body ? 'POST' : 'GET', url, socket:{localPort:4517},
      headers:{host:'localhost:4517','content-type':'application/json', ...headers}
    })
    const res = Object.assign(new EventEmitter(), {
      body:'',
      writeHead(status, headers) { Object.assign(this,{status,headers}); return this },
      write(data) { this.body += data },
      end(data = '') { this.write(data); this.writableEnded = true; this.emit('close') }
    })
    const done = new Promise(resolve => req.on('end',resolve))
    app.server.emit('request',req,res)
    req.resume()
    await done
    return res
  }
  const payload = JSON.stringify({hook_event_name:'SubagentStop',agent_type:'crew:writer',
    agent_id:'a',session_id:'s',last_assistant_message:'output'})
  const events = await request('/events')
  assert.match(events.body, /"seq":0/)
  assert.equal((await request('/hook',payload,{origin:''})).status,403)
  assert.equal((await request('/api/state',null,{host:'invalid'})).status,403)
  for (const res of [await request('/hook','{'), await request('/hook',payload,{'content-type':'text/plain'}),
    await request('/hook','x'.repeat(1048577)), await request('/hook',payload)]) {
    assert.equal(res.status,200)
    assert.equal(res.body,'')
    assert.equal(res.headers['Content-Length'],0)
  }
  await advance(50)
  assert.match(events.body, /"seq":1/)
  assert.equal(JSON.parse((await request('/api/state')).body).eventCount,1)
  assert.equal(JSON.parse((await request('/api/history?actor=writer')).body).entries[0].output,'output')
  await app.close()
  assert.equal(jobs.size,0)
  const line = await fs.readFile(path.join(dir,'raw-events.jsonl'),'utf8')
  assert.deepEqual(JSON.parse(line).payload,JSON.parse(payload))
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'state.json'),'utf8')).state.eventCount,1)
})
