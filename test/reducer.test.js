const test = require('node:test')
const assert = require('node:assert/strict')
const { normalize } = require('../lib/normalize')
const { initialState, reduce, selectWatchJobs } = require('../lib/reducer')
const { freeze } = require('./helpers/replay')
const C = require('../lib/constants')

function machine() {
  let state = initialState(0)
  function send(hook_event_name,fields={},at=0) {
    const e = hook_event_name==='tick' ? {t:'tick'} : normalize({session_id:'s',hook_event_name,...fields})
    freeze(state)
    freeze(e)
    const next = reduce(state,e,at)
    assert.deepEqual(next,reduce(state,e,at))
    state = next
    return state
  }
  return send
}
const agent = {agent_id:'a',agent_type:'crew:builder'}
const call = {tool_name:'Agent',tool_use_id:'t',tool_input:{subagent_type:'crew:builder',description:'title'}}
const response = {...call,tool_response:{agentId:'a',status:'other'}}
const bash = {tool_name:'Bash',tool_use_id:'b',tool_input:{command:'codex.sh /x.md'}}
test('unexpected event shapes are inert', () => {
  const s = freeze(initialState(0))
  for (const ev of [null,{},[],{t:'other'},{t:'tool',sid:'s'},{t:'codex.result',runId:'r1'}]) {
    assert.equal(reduce(s,ev,0),s)
  }
})
test('orphan merging transfers activity, history and indexes', () => {
  const send = machine()
  send('SubagentStart',agent)
  send('PreToolUse',{...agent,tool_name:'Read',tool_use_id:'read'})
  send('SubagentStop',{...agent,last_assistant_message:'report'})
  send('PreToolUse',call)
  const s = send('PostToolUse',response)
  assert.deepEqual(Object.keys(s.runs),['r2'])
  assert.equal(s.runs.r2.toolCount,1)
  assert.equal(s.index.agent['s|a'],'r2')
  assert.equal(s.history.builder[0].runId,'r2')
  assert.equal(s.history.builder[0].title,'title')
  assert.equal(s.board.counts.builder,1)
})
test('post alone creates an orphan and binds both ids, late signals stay inert', () => {
  const send = machine()
  const s = send('PostToolUse',response)
  assert.equal(s.index.agent['s|a'],'r1')
  assert.equal(s.index.tool['s|t'],'r1')
  assert.equal(s.runs.r1.origin,'orphan')
  send('PostToolUseFailure',{...call,error:'error'})
  send('SubagentStart',agent)
  send('SubagentStop',agent)
  send('PostToolUse',{...response,tool_response:{status:'completed',agentId:'a'}})
  assert.equal(send('PreToolUse',{...agent,tool_name:'Read'}).runs.r1.state,'failed')
  assert.deepEqual(send('tick',{},C.DONE_LINGER_MS+1).index,{agent:{},tool:{}})
})
test('known orphan without tool id, type-only alerts and matching tool post', () => {
  const send = machine()
  send('SubagentStart',agent)
  assert.equal(send('PostToolUse',response).runs.r1.toolUseId,'t')
  const note = {notification_type:'idle_prompt',agent_type:agent.agent_type}
  assert.ok(send('Notification',note).runs.r1.alert)
  const tool = {...agent,tool_name:'Read',tool_use_id:'read'}
  send('PreToolUse',tool)
  assert.equal(send('PostToolUse',{...tool,tool_use_id:'other'}).runs.r1.tool.id,'read')
  assert.equal(send('PostToolUseFailure',tool).runs.r1.tool,null)
  send('SubagentStart',{...agent,agent_id:'b'})
  assert.ok(send('Notification',note).sessions.s.alert)
})
test('launch swaps retitle completed history', () => {
  const send = machine()
  send('PreToolUse',call)
  send('PreToolUse',{...call,tool_use_id:'t2',tool_input:{...call.tool_input,description:'two'}})
  send('SubagentStart',agent)
  send('SubagentStop',agent)
  const s = send('PostToolUse',{...response,tool_use_id:'t2'})
  assert.equal(s.history.builder[0].title,'two')
  assert.equal(s.index.tool['s|t2'],'r1')
})
test('visitor loss, revival, resume, pruning and unconfirmed drop', () => {
  const send = machine()
  const v = {...agent,agent_type:'Explore'}
  send('SubagentStart',v)
  send('SessionEnd')
  assert.equal(send('SubagentStart',v).runs.r1.slot,0)
  send('SubagentStop',v)
  assert.equal(send('SubagentStart',v).runs.r1.round,2)
  assert.equal(send('tick',{},C.LOST_MS+1).runs.r1.slot,null)
  assert.deepEqual(send('tick',{},C.LOST_PRUNE_MS+1).runs,{})
  assert.deepEqual(send('tick',{},C.SESSION_PRUNE_MS+1).sessions,{})
  const other = machine()
  other('PreToolUse',{...call,tool_input:{}})
  assert.ok(other('tick',{},C.UNCONFIRMED_MS+1).effects.some(x=>x.t==='leave'))
})
test('Codex inferred start times, duplicate pre, failures and pruning', () => {
  const send = machine()
  send('PreToolUse',bash)
  assert.equal(send('PreToolUse',bash).next.run,2)
  assert.deepEqual(send('tick',{},C.UNCONFIRMED_MS+1).runs,{})
  const other = machine()
  const post = other('PostToolUse',{...bash,duration_ms:30},100)
  assert.deepEqual(selectWatchJobs(post),[{runId:'r1',resultPath:'/x.result.json',launchedAt:70,gone:true}])
  other('tick',{},C.CODEX_LOST_MS+200)
  assert.equal(other('tick',{},C.LOST_PRUNE_MS+200).runs.r1.state,'lost')
  assert.deepEqual(other('tick',{},C.WATCH_MAX_MS+200).runs,{})
  const bg = machine()
  const unknown = {...bash,tool_input:{command:'codex.sh $TMP/x.md',run_in_background:true}}
  assert.equal(bg('PostToolUse',unknown).runs.r1.launchedAt,-5000)
  const stopped = bg('Stop',{background_tasks:[{type:'shell',command:unknown.tool_input.command,status:'done'}]})
  assert.equal(stopped.runs.r1.state,'done')
  assert.equal(bg('PostToolUseFailure',unknown).runs.r1.state,'done')
  assert.equal(machine()('PostToolUseFailure',unknown).runs.r1.state,'failed')
  assert.equal(machine()('PostToolUseFailure',bash).runs.r1.codex.gone,true)
})
test('session capacity evicts idle first and run capacity evicts finished first', () => {
  let s = initialState(0)
  for (let i=0;i<=C.MAX_SESSIONS;i++) s = reduce(s,normalize({hook_event_name:'Stop',session_id:'s'+i}),i)
  assert.equal(Object.keys(s.sessions).length,C.MAX_SESSIONS)
  assert.ok(!s.sessions.s0)
  for (let i=0;i<=C.MAX_RUNS;i++) s = reduce(s,normalize({...agent,hook_event_name:'SubagentStop',session_id:'s1',agent_id:'a'+i}),100+i)
  assert.equal(Object.keys(s.runs).length,C.MAX_RUNS)
  assert.ok(!s.runs.r1)
})
test('internal stop cannot replace a bound report or close a live agent', () => {
  const send = machine()
  send('SubagentStart',agent)
  const s = send('SubagentStop',{agent_id:'a',agent_type:'',last_assistant_message:'internal'})
  assert.equal(s.runs.r1.state,'working')
  assert.deepEqual(s.history,{})
  assert.equal(send('SubagentStop',agent).history.builder[0].output,'')
})
test('lost agent revives on async confirmation and a completed alert falls back to Kasey', () => {
  const send = machine()
  send('PreToolUse',call)
  send('SubagentStart',agent)
  send('tick',{},C.LOST_MS+1)
  const post = {...response,tool_response:{agentId:'a',status:'async_launched'}}
  assert.equal(send('PostToolUse',post,C.LOST_MS+2).runs.r1.state,'working')
  send('SubagentStop',agent,C.LOST_MS+3)
  const note = {...agent,notification_type:'permission_prompt'}
  const s = send('Notification',note,C.LOST_MS+4)
  assert.equal(s.sessions.s.alert.kind,'permission_prompt')
  assert.equal(s.runs.r1.alert,null)
  assert.equal(send('SessionEnd',{},C.LOST_MS+5).sessions.s.ended,true)
  assert.deepEqual(send('tick',{},C.LOST_MS+6).sessions,{})
})
test('late completion failures never subtract another day’s count', () => {
  const send = machine()
  const midnight = Date.parse('2026-01-16T05:00:00Z')
  send('PreToolUse',call,midnight-3)
  send('SubagentStart',agent,midnight-2)
  send('SubagentStop',agent,midnight-1)
  send('SubagentStop',{...agent,agent_id:'b'},midnight)
  const s = send('PostToolUseFailure',call,midnight+1)
  assert.equal(s.history.builder[1].ok,false)
  assert.equal(s.board.counts.builder,1)
})

test('busy sessions and working runs have hard caps and admit new launches', () => {
  const send = machine()
  for (let i = 0; i < C.MAX_SESSIONS; i++) send('UserPromptSubmit',{session_id:'s'+i},i)
  send('UserPromptSubmit',{session_id:'s0'},30)
  const s = send('UserPromptSubmit',{session_id:'new'},31)
  assert.equal(Object.keys(s.sessions).length,C.MAX_SESSIONS)
  assert.ok(s.sessions.new && !s.sessions.s1)
  assert.equal(s.log[0].kind,'dropped')
  let state = initialState(0)
  for (let i = 0; i <= C.MAX_RUNS; i++) {
    state = reduce(state,normalize({session_id:'s',hook_event_name:'SubagentStart',...agent,agent_id:'a'+i}),i)
  }
  assert.equal(Object.keys(state.runs).length,C.MAX_RUNS)
  assert.ok(!state.runs.r1 && state.index.agent['s|a'+C.MAX_RUNS])
  assert.equal(state.log[0].kind,'dropped')
  const next = reduce(state,normalize({session_id:'s',hook_event_name:'PreToolUse',...call}),300)
  assert.ok(next.index.tool['s|t'])
})

test('conflicting post before second start keeps activity with the first agent', () => {
  const send = machine()
  send('PreToolUse',call)
  send('PreToolUse',{...call,tool_use_id:'two',tool_input:{...call.tool_input,description:'second'}})
  send('SubagentStart',agent)
  send('PreToolUse',{...agent,tool_name:'Read'})
  send('PostToolUse',{...call,tool_response:{agentId:'b',status:'async_launched'}})
  const s = send('PostToolUse',{...response,tool_use_id:'two'})
  const a = s.runs[s.index.agent['s|a']], b = s.runs[s.index.agent['s|b']]
  assert.equal(a.tool?.name,'Read')
  assert.equal(a.title,'second')
  assert.equal(b.toolCount,0)
  assert.equal(b.toolUseId,'t')
})

test('superseded posts cannot reclaim a path or return after its owner finishes', () => {
  const send = machine()
  send('PreToolUse',bash)
  send('PreToolUse',{...bash,tool_use_id:'new'})
  const post = {...bash,tool_input:{...bash.tool_input,run_in_background:true}}
  assert.equal(selectWatchJobs(send('PostToolUse',post)).length,1)
  const s = send('PostToolUse',{...post,tool_use_id:'unknown'})
  assert.equal(selectWatchJobs(s).length,1)
  const {serialize,deserialize} = require('../lib/store')
  const restored = deserialize(serialize(s,1),1).state
  const done = reduce(restored,{t:'codex.result',runId:'r2',outcome:'done'},2)
  assert.equal(selectWatchJobs(reduce(done,normalize({...post,session_id:'s',hook_event_name:'PostToolUse'}),3)).length,0)
})

test('unresolved background jobs match only their shell command', () => {
  const send = machine()
  for (const id of ['a','b']) send('PreToolUse',{...bash,tool_use_id:id,
    tool_input:{command:'codex.sh $TMP/'+id+'.md',run_in_background:true}})
  const s = send('Stop',{background_tasks:[{type:'shell',command:'codex.sh $TMP/a.md',status:'done'}]})
  assert.equal(s.board.counts.codex,1)
  assert.equal(s.runs.r2.state,'working')
})

test('type-only elicitation completion and response clear the matching agent', () => {
  const send = machine()
  send('SubagentStart',agent)
  for (const kind of ['elicitation_complete','elicitation_response']) {
    send('Notification',{agent_type:agent.agent_type,notification_type:'elicitation_dialog'})
    assert.equal(send('Notification',{agent_type:agent.agent_type,notification_type:kind}).runs.r1.alert,null)
  }
})

test('late failure corrects board after history eviction and restart', () => {
  const send = machine()
  for (let i=0;i<=C.HISTORY_MAX;i++) send('PostToolUse',{...call,tool_use_id:'t'+i,
    tool_response:{agentId:'a'+i,status:'completed'}})
  const {serialize,deserialize} = require('../lib/store')
  const s = deserialize(serialize(send('tick'),1),1).state
  const failure = normalize({...call,tool_use_id:'t0',session_id:'s',hook_event_name:'PostToolUseFailure'})
  assert.equal(reduce(reduce(s,failure,2),failure,3).board.counts.builder,C.HISTORY_MAX)
})

test('actor and visitor history revisions track corrections without extra done effects', () => {
  const {snapshot} = require('../lib/snapshot')
  const send = machine()
  const rev = s => snapshot(s,0).actors.find(a=>a.key==='builder').rev
  const first = send('PostToolUse',{...call,tool_response:{agentId:'a',status:'completed'}})
  const corrected = send('SubagentStop',{...agent,last_assistant_message:'better'})
  const failed = send('PostToolUseFailure',call)
  assert.ok(rev(first)>0 && rev(corrected)>rev(first) && rev(failed)>rev(corrected))
  assert.equal(failed.effects.filter(e=>e.t==='done').length,1)
  send('SubagentStart',{agent_id:'v',agent_type:'other'})
  const visitor = send('SubagentStop',{agent_id:'v',agent_type:'other'})
  assert.ok(snapshot(visitor,0).visitorRev>0)
  assert.equal(rev(visitor),rev(failed))
})

test('admitting a new session at both caps drops only the least active session and its work', () => {
  let s = initialState(0)
  function start(i,sid) {
    s = reduce(s,normalize({...agent,agent_id:'a'+i,session_id:sid,hook_event_name:'SubagentStart'}),i)
  }
  for (let i=0;i<C.MAX_RUNS;i++) start(i,'s'+(i%C.MAX_SESSIONS))
  s = reduce(s,normalize({session_id:'s0',hook_event_name:'UserPromptSubmit'}),C.MAX_RUNS)
  start(C.MAX_RUNS+1,'new')
  assert.ok(s.sessions.new && !s.sessions.s1)
  assert.ok(s.runs.r1)
  assert.ok(Object.values(s.runs).every(r=>s.sessions[r.sid]))
  assert.ok(s.log.some(x=>x.sid==='s1' && x.kind==='dropped'))
})
