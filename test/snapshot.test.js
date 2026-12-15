const test = require('node:test')
const assert = require('node:assert/strict')
const { initialState, reduce } = require('../lib/reducer')
const { normalize } = require('../lib/normalize')
const { snapshot, historyFor } = require('../lib/snapshot')
const { SESSION_ACTIVE_MS } = require('../lib/constants')
const roster = require('../lib/roster')

test('snapshot filters paths from free text and omits reports, history retains reports', () => {
  let state = initialState(0)
  const apply = fields => {
    state = reduce(state,normalize({session_id:'s',cwd:'/private/home/project',...fields}),0)
  }
  apply({hook_event_name:'UserPromptSubmit',session_title:'See /tmp/private.txt'})
  apply({hook_event_name:'SubagentStop',agent_id:'a',agent_type:'crew:writer',last_assistant_message:'/tmp/path '+'a'.repeat(500)+'private tail'})
  const view = snapshot(state,0)
  assert.doesNotMatch(JSON.stringify(view),/cwd|\/tmp|\/private|output|private tail/)
  assert.match(historyFor(state,'writer').entries[0].output,/private tail$/)
  assert.deepEqual(historyFor(state,'__proto__').entries,[])
  assert.equal(snapshot(state,SESSION_ACTIVE_MS+1).kasey.sessions.length,0)
  assert.deepEqual(view.actors.map(x=>x.key),roster.slice(1).map(m=>m.id))
  assert.equal(view.board.rows.at(-1).actor,'visitor')
})
test('distinct Codex labels and concurrent visitors including overflow slots', () => {
  let state = initialState(0)
  for (const [i,tier] of ['astra','astra','sol'].entries()) {
    state = reduce(state,normalize({hook_event_name:'PreToolUse',session_id:'s',tool_name:'Bash',
      tool_use_id:'t'+i,tool_input:{command:'codex.sh /job'+i+'.md --tier '+tier}}),i)
  }
  for (let i=0;i<6;i++) state = reduce(state,normalize({hook_event_name:'SubagentStart',
    agent_id:'a'+i,session_id:'s',agent_type:'Plan'}),10)
  const view = snapshot(state,10)
  assert.equal(view.actors.at(-1).label,'Astra + Sol')
  assert.deepEqual(view.visitors.map(x=>x.slot),[0,1,2,3,4,5])
})
