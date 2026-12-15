const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs/promises')
const os = require('node:os')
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
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'crew-home-'))
  const dir = path.join(home, '.crew-cottage')
  t.after(() => fs.rm(home, { recursive: true, force: true }))
  const { now, timers, advance, jobs } = require('./helpers/clock').clock()
  const app = createServer({ dir, userHome:home, now, timers, record:true })
  app.server.listen = (port, host, ready) => ready()
  await app.listen()
  if (process.platform !== 'win32') {
    assert.equal((await fs.stat(dir)).mode & 0o777, 0o700)
    assert.equal((await fs.stat(path.join(dir, 'state.json'))).mode & 0o777, 0o600)
  }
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
  for (const headers of [{ 'x-forwarded-for': '100.64.0.7' }, { 'tailscale-user-login': 'user@example.com' }]) {
    assert.equal((await request('/api/state', null, headers)).status, 403)
    assert.equal((await request('/hook', payload, headers)).status, 403)
  }
  const local = await request('/api/state')
  assert.equal(local.status, 200)
  assert.equal(JSON.parse(local.body).eventCount, 0)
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
  if (process.platform !== 'win32') {
    assert.equal((await fs.stat(path.join(dir, 'raw-events.jsonl'))).mode & 0o777, 0o600)
  }
  const line = await fs.readFile(path.join(dir,'raw-events.jsonl'),'utf8')
  assert.deepEqual(JSON.parse(line).payload,JSON.parse(payload))
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'state.json'),'utf8')).state.eventCount,1)
})

test('startup tightens existing data permissions', { skip: process.platform === 'win32' }, async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'crew-home-'))
  const dir = path.join(home, '.crew-cottage')
  t.after(() => fs.rm(home, { recursive: true, force: true }))
  const { now, timers } = require('./helpers/clock').clock()
  const { initialState } = require('../lib/reducer')
  const { serialize } = require('../lib/store')
  const state = path.join(dir, 'state.json')
  const raw = path.join(dir, 'raw-events.jsonl')
  const temp = state + '.tmp'
  await fs.mkdir(dir)
  await fs.chmod(dir, 0o755)
  await fs.writeFile(state, serialize(initialState(now()), now()))
  await fs.writeFile(raw, '')
  await fs.writeFile(temp, '')
  for (const file of [state, raw, temp]) await fs.chmod(file, 0o644)

  const app = createServer({ dir, userHome: home, now, timers, record: false })
  app.server.listen = (port, host, ready) => ready()
  await app.listen()
  try {
    assert.equal((await fs.stat(dir)).mode & 0o777, 0o700)
    for (const file of [state, raw, temp]) assert.equal((await fs.stat(file)).mode & 0o777, 0o600)
  } finally {
    await app.close()
  }
})

async function harness(t) {
  const {EventEmitter} = require('node:events')
  const {Readable} = require('node:stream')
  const dir = await fs.mkdtemp(path.join(__dirname,'events-'))
  const clock = require('./helpers/clock').clock()
  const app = createServer({dir,now:clock.now,timers:clock.timers,record:false})
  app.server.listen = (port,host,ready) => ready()
  await app.listen()
  t.after(async () => {
    await app.close()
    await fs.rm(dir,{recursive:true,force:true})
  })
  function request(url,payload) {
    const req = Object.assign(Readable.from(payload ? [Buffer.from(JSON.stringify(payload))] : []),{
      method:payload?'POST':'GET',url,socket:{localPort:4517},
      headers:{host:'localhost:4517','content-type':'application/json'}
    })
    const res = Object.assign(new EventEmitter(),{
      frames:[], writeHead(status){ this.status=status; return this },
      write(frame){ this.frames.push(frame); return false },
      destroy(){ this.destroyed=true; this.emit('close') },
      end(data=''){ this.body=data; this.writableEnded=true; this.emit('close') }
    })
    res.finished = new Promise(resolve=>res.once('close',()=>resolve(res)))
    app.server.emit('request',req,res)
    return res
  }
  return {dir,request,...clock}
}

test('static files reject symlinks outside public',async t => {
  const {request,dir} = await harness(t)
  const name = path.basename(dir)+'.js'
  const link = path.join(__dirname,'../public',name)
  await fs.symlink(require.resolve('../server'),link)
  t.after(()=>fs.unlink(link))
  assert.equal((await request('/'+name).finished).status,403)
})

test('resume acknowledgement follows the prior read and fails open at 300 ms',async t => {
  const {request,dir,advance} = await harness(t)
  const launch = id => request('/hook',{session_id:'s',hook_event_name:'PreToolUse',tool_name:'Bash',
    tool_use_id:id,cwd:dir,tool_input:{command:'codex.sh job.md --resume'}})
  await launch('a').finished
  const file = path.join(dir,'job.result.json')
  await fs.writeFile(file,JSON.stringify({rawOutput:'previous'}))
  const res = await launch('b').finished
  assert.equal(res.status,200)
  assert.equal(res.body,'')
  await fs.truncate(file)
  const history = JSON.parse(request('/api/history?actor=codex').body)
  assert.equal(history.entries[0]?.output,'previous')
  const stat = fs.stat
  let release
  const gate = new Promise(resolve=>{ release=resolve })
  fs.stat = async name => { if (name===file) await gate; return stat(name) }
  try {
    const slow = launch('c')
    await new Promise(resolve=>setImmediate(resolve))
    await advance(299)
    assert.ok(!slow.writableEnded)
    await advance(1)
    assert.equal(slow.status,200)
    assert.equal(slow.body,'')
  } finally { fs.stat=stat; release() }
})

test('SSE coalesces blocked snapshots, skips heartbeats and closes stalled clients',async t => {
  const {request,advance} = await harness(t)
  const stream = request('/events')
  for (let i=0;i<3;i++) {
    await request('/hook',{hook_event_name:'UserPromptSubmit',session_id:'s'}).finished
    await advance(50)
  }
  await advance(20000)
  assert.equal(stream.frames.length,1)
  stream.emit('drain')
  assert.equal(stream.frames.length,2)
  assert.match(stream.frames[1],/"eventCount":3/)
  await advance(60000)
  assert.ok(stream.destroyed)
})
