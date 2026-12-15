const test = require('node:test')
const assert = require('node:assert/strict')
const { normalize, actorOf, textOf, clean } = require('../lib/normalize')
const hook = (hook_event_name, extra) => normalize({ hook_event_name, session_id:'s', ...extra })
const tool = (tool_name, tool_input, extra) => hook('PreToolUse', { tool_name, tool_input, ...extra })

test('actors and safe strings', () => {
  assert.deepEqual(actorOf('crew:deep-researcher'), { actor:'deep-researcher', label:'Deep Researcher', kind:'agent' })
  for (const name of ['crew:codex','crew:unknown','crew:kasey','Explore']) assert.equal(actorOf(name).actor, 'visitor')
  assert.equal(actorOf(''), null)
  assert.equal(clean('a\0\tb\n  c', 10), 'a b c')
  assert.equal(clean('😀😀😀', 2), '😀…')
  assert.equal(clean('a\nb', 3, { multiline:true }), 'a\nb')
  assert.equal(clean(9), '')
  assert.deepEqual(['x',{text:'y'},[{text:'a'},null,{text:'b'}],{}].map(textOf), ['x','y','a\nb',''])
})
test('common fields, ids and session hooks', () => {
  const e = hook('UserPromptSubmit', { session_title:'title', prompt:'private', cwd:'/abc/x', agent_type:'crew:writer' })
  assert.deepEqual(e, { sid:'s', cwd:'/abc/x', project:'x', agent:null, t:'prompt', title:'title' })
  for (const session_id of ['__proto__','constructor','a|b',null,{},'x'.repeat(129)]) {
    assert.equal(hook('Stop',{session_id}).t, 'ignored')
  }
  assert.equal(hook('SessionStart').t,'ignored')
  assert.equal(hook('SessionEnd',{reason:'clear'}).reason,'clear')
  const tasks = ['running','DONE','killed'].map(status => ({ type:'shell', status, command:'codex.sh job.md' }))
  tasks.push({ type:'shell',command:'echo' }, {type:'subagent'})
  assert.deepEqual(hook('Stop',{background_tasks:tasks}).shells.map(x => x.state), ['running','exited','exited'])
})
test('agent calls and agent hooks take only selected response fields', () => {
  assert.equal(tool('Task',{}).agentType,'general-purpose')
  const e = tool('Agent',{ name:'name',run_in_background:true,subagent_type:'Plan' })
  assert.equal(e.title,'name')
  assert.equal(e.background,true)
  const post = hook('PostToolUse',{tool_name:'Agent',tool_response:{status:'completed',agentId:'a',content:'text',secret:'no'}})
  assert.equal(post.agentId,'a')
  assert.equal(post.output,'text')
  assert.ok(!JSON.stringify(post).includes('secret'))
  assert.equal(hook('PostToolUseFailure',{tool_name:'Task',is_interrupt:true}).interrupt,true)
  assert.equal(hook('SubagentStart').t,'ignored')
  assert.equal(hook('SubagentStart',{agent_id:'a'}).t,'agent.start')
  assert.equal(hook('SubagentStop',{agent_id:'a',last_assistant_message:'ok'}).output,'ok')
})
test('display details and handback', () => {
  for (const name of ['Edit','Read','Write','NotebookEdit']) assert.equal(tool(name,{file_path:'/a/b'}).tool.detail,'b')
  for (const name of ['Glob','Grep']) assert.equal(tool(name,{pattern:'abc'}).tool.detail,'abc')
  assert.equal(tool('WebFetch',{url:'https://example.com/foo'}).tool.detail,'example.com')
  assert.equal(tool('WebFetch',{url:'!'}).tool.detail,'')
  assert.equal(tool('WebSearch',{query:'q'}).tool.detail,'q')
  assert.equal(tool('Bash',{command:'/bin/git status'}).tool.detail,'git')
  assert.equal(tool('mcp__test__lookup',{}).tool.short,'lookup')
  assert.equal(tool('SubagentHandback',{message:'m'}).handback,'m')
  for (const hookName of ['PostToolUse','PostToolUseFailure']) {
    assert.equal(hook(hookName,{tool_name:'SubagentHandback',tool_input:{message:'m'}}).handback,null)
  }
})
test('Codex phases and notifications', () => {
  for (const [name,phase] of [['PreToolUse','pre'],['PostToolUse','post'],['PostToolUseFailure','fail']]) {
    const e = hook(name,{tool_name:'Bash',tool_input:{command:'codex.sh /x.md'},tool_response:'--- Report (x)\ny'})
    assert.equal(e.phase,phase)
    assert.equal(e.fallbackReport,'y')
  }
  for (const notification_type of ['permission_prompt','idle_prompt','agent_needs_input','elicitation_dialog']) {
    assert.equal(hook('Notification',{notification_type}).alert,true)
  }
  for (const notification_type of ['elicitation_complete','elicitation_response']) {
    assert.equal(hook('Notification',{notification_type}).alert,false)
  }
  assert.equal(hook('Notification',{notification_type:'auth_success'}).t,'ignored')
})
