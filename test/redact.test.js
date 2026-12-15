const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRedactor, hasSecret } = require('../lib/redact')
const { record } = require('../bin/record-fixtures')
const home = '/Users/someone'

function shape(x) {
  if (Array.isArray(x)) return x.map(shape)
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,shape(v)]))
  return x === null ? null : typeof x
}
test('redaction preserves shape, stable ids, selected strings and paths only', () => {
  const redact = createRedactor({home})
  const raw = { session_id:'s',tool_use_id:'x',agent_id:'a',id:'o',tool_name:'Read',password:'p',
    message:'😀x',content:[{text:'/secret', type:'text', other:null}], cwd:home+'/project',
    nested:[{agentId:'a',extra:'/home/abc/y',cookies:['abc'],path:'/Users/a/b c'},true,42,'new'] }
  const safe = redact(raw)
  assert.deepEqual(shape(safe),shape(raw))
  assert.deepEqual(safe,{session_id:'sess-1',tool_use_id:'toolu-1',agent_id:'agent-1',id:'id-1',tool_name:'Read',
    password:'<secret>',message:'<redacted:2>',content:[{text:'<redacted:7>',type:'text',other:null}],
    cwd:'/home/user/project',nested:[{agentId:'agent-1',extra:'/home/user/y',cookies:['<secret>'],path:'/home/user/b c'},true,42,'<redacted:3>']})
  assert.deepEqual(redact({session_id:'s',agentId:'a',id:'second'}),{session_id:'sess-1',agentId:'agent-1',id:'id-2'})
})
test('redacted commands preserve only launch details or flag names', () => {
  const redact = createRedactor({home})
  const command = '/a/codex.sh '+home+'/x.md --tier sol --resume --read-only --cwd /Users/b/x --effort high'
  assert.equal(redact({command}).command,'codex.sh /home/user/x.md --tier sol --resume --read-only --cwd /home/user/x')
  assert.equal(redact({command:'/bin/git commit -m secret --token=secret'}).command,'git -m --token')
})
test('scans surviving strings for each secret family', () => {
  const redact = createRedactor({home})
  for (const token of ['sk-'+'x'.repeat(16),'ghp_'+'x'.repeat(20),'github_pat_'+'1'.repeat(20),
    'xoxb-1234567890','AKIA0123456789ABCDEF','eyJabc.de.fg','Bearer abc','-----BEGIN RSA PRIVATE KEY-----','a'.repeat(32)]) {
    assert.ok(hasSecret(token))
    assert.equal(redact({model:token}).model,'<secret>')
    assert.equal(hasSecret(redact({cwd:'/tmp/'+token}).cwd),false)
  }
})
test('session recording offsets, event limit, readback and removal on unsafe strings', t => {
  const dir = fs.mkdtempSync(path.join(__dirname,'fixtures-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const input = path.join(dir,'raw'), out = path.join(dir,'out')
  const rows = ['a','b','a','b'].map((session_id,i)=>({receivedAt:new Date(100*i).toISOString(),payload:{session_id,prompt:'private'}}))
  const write = () => fs.writeFileSync(input,rows.map(x=>JSON.stringify(x)).join('\n'))
  write()
  assert.equal(record({input,out,max:3,home,username:'someone'}),2)
  const read = n => fs.readFileSync(path.join(out,'recorded-'+n+'.jsonl'),'utf8').trim().split('\n').map(JSON.parse)
  assert.deepEqual(read(1).map(x=>x.at),[0,200])
  assert.deepEqual(read(2).map(x=>x.at),[0])
  assert.equal(read(1)[0].payload.prompt,'<redacted:7>')
  assert.equal(record({input,out,max:1,home,username:'someone'}),1)
  assert.deepEqual(read(1).map(x=>x.at),[0,200])
  assert.deepEqual(read(3).map(x=>x.at),[0])
  fs.unlinkSync(path.join(out,'recorded-2.jsonl'))
  assert.equal(record({input,out,max:2,home,username:'someone'}),2)
  assert.deepEqual(read(2).map(x=>x.at),[0])
  assert.deepEqual(read(4).map(x=>x.at),[0])
  // Keys are preserved, so a private key name must still fail readback.
  rows[1].payload.someone = 'private'
  write()
  const bad = path.join(dir,'bad')
  assert.throws(()=>record({input,out:bad,home,username:'someone'}),/privacy/)
  assert.deepEqual(fs.readdirSync(bad),[])
})

test('transcript and background task paths retain their structure without home slugs', t => {
  const home = '/Users/alexdoe'
  const uuid = '12345678-1234-1234-1234-123456789abc'
  const project = home + '/.claude/projects/-Users-alexdoe-Fun/' + uuid
  const tasks = '/private/tmp/claude-501/-Users-AlexDoe-Fun/' + uuid + '/tasks/'
  const payload = {
    session_id: 's',
    transcript_path: project + '.jsonl',
    agent_transcript_path: project + '/subagents/agent-a1.jsonl',
    tool_response: {
      outputFile: tasks + 'a1.output',
      backgroundOutputPath: tasks + 'task1.output'
    }
  }
  const safe = createRedactor({ home })(payload)
  assert.doesNotMatch(JSON.stringify(safe), /alexdoe/i)
  const safeProject = '/home/user/.claude/projects/-home-user-Fun/<secret>'
  const safeTasks = '/private/tmp/claude-501/-home-user-Fun/<secret>/tasks/'
  assert.equal(safe.transcript_path, safeProject + '.jsonl')
  assert.equal(safe.agent_transcript_path, safeProject + '/subagents/agent-a1.jsonl')
  assert.equal(safe.tool_response.outputFile, safeTasks + 'a1.output')
  assert.equal(safe.tool_response.backgroundOutputPath, safeTasks + 'task1.output')

  const dir = fs.mkdtempSync(path.join(__dirname, 'fixtures-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const input = path.join(dir, 'raw.jsonl')
  const out = path.join(dir, 'out')
  const row = { receivedAt: '2026-01-15T15:00:00Z', payload: { ...payload, model: 'local-loginname' } }
  fs.writeFileSync(input, JSON.stringify(row) + '\n')
  assert.equal(record({ input, out, home, username: 'loginname' }), 1)
  const recorded = fs.readFileSync(path.join(out, 'recorded-1.jsonl'), 'utf8')
  assert.doesNotMatch(recorded, /alexdoe|loginname/i)
  assert.deepEqual(JSON.parse(recorded).payload, { ...safe, model: 'local-user' })
})

test('names are literal, case-insensitive and removed from paths, kept values and commands', () => {
  const redact = createRedactor({ home: '/Users/alexdoe', username: 'a.lee' })
  const safe = redact({
    model: 'A.LEE-AlexDoe-axlee',
    reason: 'project -Users-alexdoe-Fun',
    scratchpad_dir: '/tmp/A.LEE work/AlexDoe',
    backgroundOutputPath: '/tmp/alexdoe work/a.lee.output',
    command: 'codex.sh /tmp/-Users-alexdoe-Fun/A.LEE.md --cwd /work/ALEXDOE',
    nested: { command: '/bin/alexdoe-tool --alexdoe' }
  })
  assert.doesNotMatch(JSON.stringify(safe), /alexdoe|a\.lee/i)
  assert.equal(safe.model, 'user-user-axlee')
  assert.equal(safe.reason, 'project -home-user-Fun')
  assert.equal(safe.scratchpad_dir, '/tmp/user work/user')
  assert.equal(safe.backgroundOutputPath, '/tmp/user work/user.output')
  assert.equal(safe.command, 'codex.sh /tmp/-home-user-Fun/user.md --tier astra --cwd /work/user')
  assert.equal(safe.nested.command, 'user-tool --user')
  const short = createRedactor({ home: '/Users/al', username: 'jo' })
  assert.equal(short({ model: 'local job -Users-al' }).model, 'local job -home-user')
})
