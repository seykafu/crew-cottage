const test = require('node:test')
const assert = require('node:assert/strict')
const { inspectResult, createCodexWatcher } = require('../lib/codex-watcher')
const { WATCH_MAX_MS, RESULT_READ_MAX } = require('../lib/constants')
const job = { runId:'r1', launchedAt:10, resultPath:'/file', gone:true }
const file = { size:2, mtimeMs:10, text:'{}' }
const inspect = (f,memo,at=20) => inspectResult(job,f,memo,at)
test('timeout, freshness, statuses, missing, invalid, size cap', () => {
  assert.equal(inspect(file,undefined,WATCH_MAX_MS+11).result.why,'timeout')
  for (const f of [null,{...file,size:0},{...file,mtimeMs:9}]) {
    const first = inspect(f)
    assert.equal(first.result,null)
    assert.equal(inspect(f,first.memo).result.why,'no result')
  }
  for (const status of [0,null,undefined,1]) {
    const { result } = inspect({...file,text:JSON.stringify({status,rawOutput:' yes ',touchedFiles:['/a/b/c',1]})})
    assert.equal(result.outcome,status ? 'failed' : 'done')
    assert.equal(result.report,'yes')
    assert.deepEqual(result.touchedFiles,['b/c'])
  }
  for (const f of [{...file,text:'{'},{...file,size:RESULT_READ_MAX+1}]) {
    const first = inspect(f)
    assert.equal(first.result,null)
    assert.equal(inspect({...f,mtimeMs:11},first.memo).result,null)
    assert.equal(inspect(f,first.memo).result.why,'invalid result')
  }
})
test('sync retains memo, reads only fresh data, drops settled jobs', async () => {
  let reads = 0, stat = { ...file, mtimeMs:9 }
  const fs = { stat:async () => stat, readFile:async () => { reads++; return '{' } }
  const results = []
  const watcher = createCodexWatcher({fs,now:()=>20,onResult:e=>results.push(e)})
  watcher.sync([job])
  await watcher.poll()
  assert.equal(reads,0)
  stat = file
  await watcher.poll()
  watcher.sync([{...job}])
  await watcher.poll()
  await watcher.poll()
  assert.equal(reads,2)
  assert.equal(results[0].why,'invalid result')
  fs.stat = async () => { throw new Error('read error') }
  watcher.sync([job])
  await watcher.poll()
  await watcher.poll()
  assert.equal(results[1].outcome,'missing')
  watcher.stop()
})

test('pre-launch polling reads only the result about to be reused',async () => {
  const paths = []
  const fs = {async stat(path){ paths.push(path); return file }, async readFile(){ return '{}' }}
  const watcher = createCodexWatcher({fs,now:()=>20,onResult(){}})
  watcher.sync([job,{...job,runId:'r2',resultPath:'/other'}])
  await watcher.poll('/other')
  assert.deepEqual(paths,['/other'])
  await watcher.poll()
  assert.deepEqual(paths,['/other','/file'])
})
