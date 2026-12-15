const test = require('node:test')
const assert = require('node:assert/strict')
const { createState } = require('../lib/state')
const { clock } = require('./helpers/clock')

test('hook queue consumes an old result before reuse and re-arms after restart', async () => {
  const { now, timers, advance, jobs } = clock(1000)
  let saved, file
  const fs = {
    async mkdir() {},
    async chmod() {},
    async readFile() {
      if (!saved) throw Object.assign(new Error(), { code:'ENOENT' })
      return saved
    },
    async rename() {},
    async stat(path) {
      assert.equal(path,'/home/user/s/job.result.json')
      return {size:file.bytes.length,mtimeMs:file.at}
    },
    async open(path,flag) {
      if (flag === 'w') return {
        async writeFile(text) { saved = text },
        async sync() {}, async close() {}
      }
      return {
        stat:async () => ({...await fs.stat(path),isFile:()=>true}),
        read:async bytes => ({bytesRead:file.bytes.copy(bytes)}),
        async close() {}
      }
    }
  }
  function launch(id) {
    return {session_id:'s', hook_event_name:'PreToolUse', tool_name:'Bash',tool_use_id:id,
      tool_input:{command:'~/.claude/plugins/crew/scripts/codex.sh ~/s/job.md --cwd /work',run_in_background:true}}
  }
  const options = {home:'/home/user',dir:'/data',now,timers,fs,record:false}
  const app = createState(options)
  await app.init()
  let notices = 0
  app.onChange(()=>notices++)
  await Promise.all([app.applyEvent(launch('one')),app.applyEvent({...launch('one'),hook_event_name:'PostToolUse'})])
  await advance(49)
  assert.equal(notices,0)
  file = {at:now(),bytes:Buffer.from('{"rawOutput":"first"}')}
  await advance(1)
  assert.equal(notices,1)
  await app.applyEvent(launch('two'))
  assert.equal(app.history('codex').entries[0].output,'first')
  assert.equal(app.snapshot().actors.at(-1).count,1)
  await app.close()
  assert.equal(jobs.size,0)
  const next = createState(options)
  await next.init()
  await advance(2000)
  assert.equal(next.history('codex').entries.length,1)
  file = {at:now(),bytes:Buffer.from('{"rawOutput":"second"}')}
  await advance(2000)
  assert.deepEqual(next.history('codex').entries.map(x=>x.output),['second','first'])
  assert.equal(next.snapshot().board.total,2)
  await next.close()
  assert.equal(jobs.size,0)
})
