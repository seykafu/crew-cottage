const test = require('node:test')
const assert = require('node:assert/strict')
const { serialize, deserialize, createStore } = require('../lib/store')
const { initialState, reduce } = require('../lib/reducer')
const { normalize } = require('../lib/normalize')
const { clock } = require('./helpers/clock')
const { RAW_ROTATE_BYTES, LOST_MS } = require('../lib/constants')

const start = normalize({hook_event_name:'SubagentStart',agent_id:'a',agent_type:'crew:writer',session_id:'s'})
const state = reduce(initialState(0), start, 0)
test('serialization validates records, rebuilds indexes, clamps ids and ticks', () => {
  const text = serialize(state, 1)
  assert.doesNotMatch(text, /"(index|effects)":/)
  assert.deepEqual(deserialize(text,1).state,state)
  const raw = JSON.parse(text)
  const s = raw.state
  s.next.run = 0
  s.sessions.other = { ...s.sessions.s,sid:'other',busy:42 }
  s.sessions.s.title = 'x'.repeat(1000)
  s.runs.r2 = { ...s.runs.r1, id:'r2',agentId:'a|b' }
  s.runs.r1.extra = 'ignored'
  s.history.writer = [{}]
  s.log.push({...s.log[0],sid:'__proto__'})
  const { state:loaded } = deserialize(JSON.stringify(raw),LOST_MS+1)
  assert.deepEqual(Object.keys(loaded.sessions),['s'])
  assert.equal(loaded.sessions.s.title.length,80)
  assert.equal(loaded.next.run,2)
  assert.deepEqual(Object.keys(loaded.runs),['r1'])
  assert.equal(loaded.runs.r1.state,'lost')
  assert.ok(!('extra' in loaded.runs.r1))
  assert.deepEqual(loaded.history.writer,[])
  assert.equal(loaded.index.agent['s|a'],'r1')
  assert.ok(loaded.log.every(x=>x.sid==='s'))
})

function setup() {
  const { now,timers,advance } = clock(100)
  const calls = [], files = new Map()
  const fs = {
    async mkdir() {},
    async chmod() {},
    async readFile(path) {
      if (!files.has(path)) throw Object.assign(new Error(),{code:'ENOENT'})
      return files.get(path)
    },
    async stat(path) { return {size:(await this.readFile(path)).length} },
    async appendFile(path,text) { files.set(path,(files.get(path)||'')+text) },
    async open(path,flag,mode) {
      calls.push([path,flag,mode])
      return {
        async writeFile(text) { files.set(path,text); calls.push('write') },
        async sync() { calls.push('sync') },
        async close() { calls.push('close') }
      }
    },
    async rename(a,b) { files.set(b,files.get(a)); files.delete(a); calls.push(['rename',a,b]) },
    async readdir() { return [...files.keys()].map(x=>x.slice(3)) },
    async unlink(path) { files.delete(path) }
  }
  const store = createStore({dir:'/d',now,fs,setTimer:timers.setTimeout,clearTimer:timers.clearTimeout})
  return { store, files, calls, advance, fs }
}
test('debounce and max wait preserve write, sync and rename order', async () => {
  const {store,calls,advance} = setup()
  assert.equal((await store.load()).epoch,100)
  const writeCalls = [['/d/state.json.tmp','w',0o600],'write','sync','close',['rename','/d/state.json.tmp','/d/state.json']]
  assert.deepEqual(calls.splice(0),writeCalls)
  for (let i=0;i<10;i++) {
    store.save(state)
    assert.equal(calls.length,0)
    await advance(500)
  }
  assert.deepEqual(calls,writeCalls)
  store.save(state)
  await advance(999)
  assert.equal(calls.length,5)
  await advance(1)
  assert.equal(calls.length,10)
})
test('flush drains latest save while writing', async () => {
  const {store,calls,files} = setup()
  store.save(state)
  const flushing = store.flush()
  store.save({...state,seq:2})
  store.save({...state,seq:3})
  await flushing
  assert.equal(calls.length,10)
  assert.equal(JSON.parse(files.get('/d/state.json')).state.seq,3)
})
test('corrupt and incompatible states set aside, newest three corrupt preserved', async t => {
  const {store,files} = setup()
  const original = console.error
  let errors = 0
  console.error = () => { errors++ }
  t.after(() => { console.error = original })
  for (const n of [2,21,33]) files.set('/d/state.corrupt-'+n+'.json','bad')
  files.set('/d/state.json','{')
  assert.deepEqual(await store.load(),initialState(100))
  assert.equal(errors,1)
  assert.equal(files.size,3)
  assert.ok(!files.has('/d/state.corrupt-2.json'))
  files.set('/d/state.json','{"schema":2}')
  await store.load()
  assert.ok(files.has('/d/state.schema-2-100.json'))
})
test('raw log rotates one generation, preserving queue order', async () => {
  const {store,files} = setup()
  files.set('/d/raw-events.jsonl',{length:RAW_ROTATE_BYTES})
  await Promise.all([store.appendRaw('one\n'),store.appendRaw('two\n')])
  assert.equal(files.get('/d/raw-events.jsonl'),'one\ntwo\n')
  assert.equal(files.get('/d/raw-events.1.jsonl').length,RAW_ROTATE_BYTES)
})
