# Crew Cottage: event model and state machine

Design for the implementer. Zero dependencies, Node 18+, CommonJS in `lib/`, ES module in `public/`.
Hook facts come from the research notes (Claude Code docs fetched 2026-12-15). Where a payload shape is
undocumented the design does not depend on it; those spots are listed in [Assumptions](#11-assumptions-to-verify-with-the-first-recording).

Pipeline:

```
POST /hook -> appendRaw(payload) -> normalize(payload, env) -> reduce(state, ev, now) -> store.save
                                                                   |-> watcher.sync(selectWatchJobs(state))
                                                                   |-> SSE: snapshot(state, now)
timer -> reduce(state, {t:'tick'}, now)          watcher poll -> reduce(state, {t:'codex.result',...}, now)
```

## 1. Constants (`lib/constants.js`)

| Name | Value | Meaning |
|---|---|---|
| `LOST_MS` | 30 min | agent/visitor run `working` with no events becomes `lost` |
| `CODEX_LOST_MS` | 120 min | same for Codex runs (no hook fires while a background shell runs) |
| `UNCONFIRMED_MS` | 15 min | a run whose launch was never confirmed is dropped (foreground Bash cannot outlast 10 min) |
| `LOST_PRUNE_MS` | 6 h | a `lost` run is dropped |
| `DONE_LINGER_MS` | 10 min | a `done`/`failed` run stays in `runs` to absorb late and duplicate events, then is dropped |
| `WATCH_MAX_MS` | 24 h | the watcher gives up on a result file |
| `WATCH_INTERVAL_MS` | 2000 | result file poll interval |
| `TICK_MS` | 10 000 | server tick interval |
| `SESSION_ACTIVE_MS` | 15 min | a session with no events and no open runs leaves Kasey's bubble |
| `SESSION_PRUNE_MS` | 24 h | such a session is deleted |
| `OUTPUT_MAX` | 20 000 chars | stored output per history entry |
| `EXCERPT_MAX` | 400 chars | excerpt kept on every history entry |
| `HISTORY_MAX` | 50 | history entries per actor |
| `FULL_OUTPUT_KEEP` | 5 | newest entries per actor that keep `output`; older keep only `excerpt` |
| `LOG_MAX` | 500 (snapshot sends newest 100) | today's log entries |
| `EFFECTS_MAX` | 50 | effect ring |
| `EFFECT_TTL_MS` | 10 000 | client skips older effects |
| `LABEL_MAX` / `DETAIL_MAX` / `MESSAGE_MAX` | 80 / 120 / 300 chars | titles, projects, tool names, agent types / tool detail / notification and error text |
| `MAX_SESSIONS` / `MAX_RUNS` | 20 / 200 | evict oldest inactive session / oldest non-working run |
| `RESULT_READ_MAX` | 4 MiB | larger result files are read truncated and treated as invalid JSON |
| `SAVE_DEBOUNCE_MS` / `SAVE_MAX_WAIT_MS` | 1000 / 5000 | persistence debounce |
| `RAW_ROTATE_BYTES` | 20 MiB | `raw-events.jsonl` rotates to `raw-events.1.jsonl` (one generation) |
| `ID_RE` | `/^[A-Za-z0-9_.:-]{1,128}$/` | every id taken from a payload must match |
| `TZ` | `America/Toronto` | day boundary |

Worst case persisted size: 9 actors x (5 x 20 000 + 50 x 400) chars, about 1.1 MB.

## 2. Actors

| `actor` key | Source | Notes |
|---|---|---|
| `kasey` | main thread: no `agent_id` (even if `agent_type` is set by `--agent`) | one sprite for all sessions |
| `builder` `writer` `researcher` `deep-researcher` `artist` `composer` | `agent_type`/`subagent_type` exactly `crew:<key>` | ids come from `lib/roster.js` |
| `codex` | Bash command running `codex.sh` / `task.sh` | label `Astra` or `Sol` per job |
| `visitor` | any other non-empty agent type (`Explore`, `Plan`, `general-purpose`, `claude-code-guide`, `crew:unknown`, ...) | label = the agent type, capped |
| (ignored) | `agent_id` present, `agent_type` empty or missing, and the `agent_id` is not already bound to a run | internal agents |

`actorOf(agentType) -> {actor, kind:'agent'|'visitor', label} | null` lives in `lib/normalize.js`.
An Agent call with no `subagent_type` is `general-purpose` (a visitor).

## 3. Normalized events

`normalize(payload, env)` is the only place that knows payload shapes. It never throws: any non-object input,
missing field or wrong type yields `{t:'ignored', reason}`. `env = { home }` (absolute home directory, for `~`).

```js
// Common to every event except 'tick', 'codex.result' and 'ignored':
//   sid: string (ID_RE, else the whole event is ignored)
//   cwd: string|null (capped 1024; never leaves the server)   project: string (basename(cwd) || 'unknown', LABEL_MAX)
//   agent: null | { id: string, type: string }   // null = main thread. id must match ID_RE, else agent = null
//                                                // type '' allowed here; the reducer decides (section 2)
/** @typedef {
  | { t:'prompt', title: string }                                              // session_title, may be ''
  | { t:'tool', phase:'pre'|'post'|'fail', toolUseId: string|null,
      tool: { name: string, short: string, detail: string }, handback: string|null }
  | { t:'agent.call', phase:'pre'|'post'|'fail', toolUseId: string|null,
      agentType: string, title: string, background: boolean|null,
      agentId: string|null,                       // post: tool_response.agentId
      status: 'completed'|'async_launched'|'other'|null,                       // post only
      output: string, error: string, interrupt: boolean }
  | { t:'agent.start', agentId: string, agentType: string }
  | { t:'agent.stop',  agentId: string, agentType: string, output: string }    // last_assistant_message
  | { t:'codex.call', phase:'pre'|'post'|'fail', toolUseId: string|null, job: CodexJob,
      background: boolean, durationMs: number|null, error: string, fallbackReport: string }
  | { t:'codex.result', runId: string, outcome:'done'|'failed'|'missing', status: number|null,
      threadId: string, report: string, touchedFiles: string[], mtimeMs: number|null, why: string }
  | { t:'notify', kind: string, alert: boolean, message: string, title: string,
      agentType: string }                         // raw agent_type, kept even when there is no agent_id
  | { t:'turn.end', shells: Array<{ state:'running'|'exited', resultPath: string|null }> }
  | { t:'session.end', reason: string }
  | { t:'tick' }
  | { t:'ignored', reason: string }
} Ev */
/** @typedef {{ script:'codex'|'task', tier:'astra'|'sol', label:'Astra'|'Sol', resume: boolean, readOnly: boolean,
               promptName: string,            // basename without .md, LABEL_MAX
               resultPath: string|null }} CodexJob   // absolute path, or null when it cannot be resolved */
```

`tick` and `codex.result` are made by the server and the watcher, never by `normalize`.

### 3.1 Mapping table

`A` = `tool_name` is `Agent` or `Task`. `C` = `tool_name` is `Bash` and `parseCodexCommand(tool_input.command, cwd, home)` is not null.

| `hook_event_name` | Condition | Event | Field sources |
|---|---|---|---|
| `UserPromptSubmit` | | `prompt` | `title` = `session_title`. `prompt` text is dropped. |
| `PreToolUse` | A | `agent.call` pre | `agentType` = `tool_input.subagent_type` or `'general-purpose'`; `title` = `tool_input.description` or `tool_input.name` or `''`; `background` = `tool_input.run_in_background` if boolean else null |
| `PostToolUse` | A | `agent.call` post | plus `agentId` = `tool_response.agentId`; `status` = `tool_response.status` mapped to `completed`, `async_launched`, else `other`; `output` = `textOf(tool_response.content)` |
| `PostToolUseFailure` | A | `agent.call` fail | `error`, `interrupt` = `is_interrupt === true` |
| `PreToolUse` / `PostToolUse` / `PostToolUseFailure` | C | `codex.call` pre / post / fail | `job` from the command; `background` = `tool_input.run_in_background === true`; `durationMs`; `error`; `fallbackReport` = text after the line starting `--- Report (` in `tool_response` if it is a string, or in `tool_response.stdout` if that is a string, else `''` |
| `PreToolUse` / `PostToolUse` / `PostToolUseFailure` | otherwise | `tool` pre / post / fail | `tool` per 3.3; `handback` = `tool_input.message` when `tool_name === 'SubagentHandback'` and phase is pre, else null |
| `SubagentStart` | `agent_id` matches `ID_RE` | `agent.start` | `agent_id`, `agent_type` |
| `SubagentStop` | same | `agent.stop` | `output` = `last_assistant_message` |
| `Notification` | `notification_type` in `permission_prompt`, `idle_prompt`, `agent_needs_input`, `elicitation_dialog` | `notify`, `alert:true` | `message`, `title`, `agentType` = `agent_type` or `''` |
| `Notification` | `notification_type` in `elicitation_complete`, `elicitation_response` | `notify`, `alert:false` | |
| `Notification` | any other type | `ignored` | |
| `Stop` | | `turn.end` | `shells` = `background_tasks` entries with `type === 'shell'`: `state` = `'exited'` when `status` matches `/^(completed|failed|killed|exited|done|error|stopped|cancelled)$/i`, else `'running'`; `resultPath` from `parseCodexCommand(command, cwd, home)`. Entries that are not Codex commands are dropped. |
| `SessionEnd` | | `session.end` | `reason` |
| anything else, or missing `hook_event_name` | | `ignored` | (`SessionStart` has no http hook; a session starts at its first event) |

`agent` is set from `agent_id`/`agent_type` on every row. For `SubagentStart`/`SubagentStop` it equals `{id: agentId, type: agentType}`.

### 3.2 Strings

Every string from a payload goes through `clean(value, max, {multiline})` in `normalize`: non-strings become `''`;
control characters `[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]` are removed; unless `multiline`, whitespace
runs collapse to one space; the result is cut to `max` code points with a trailing `…`. Outputs (`output`,
`report`, `handback`, `fallbackReport`) use `OUTPUT_MAX` and `multiline`. `error` and `message` use `MESSAGE_MAX`.
`textOf(x)`: a string is itself; an array is its items' string `text` fields joined with `\n`; an object with a
string `text` is that; anything else is `''`. Ids that fail `ID_RE` become null (for `session_id`: the event is
ignored). This also keeps `__proto__` and similar out of object keys.

### 3.3 Tool display

`tool.name` = `tool_name` cleaned to `LABEL_MAX`. `tool.short` = the part after the last `__` for `mcp__*` names, else `name`.

| Tool | `detail` (cleaned to `DETAIL_MAX`) |
|---|---|
| `Bash` | basename of the first token of `tool_input.command` |
| `Read` `Edit` `Write` `NotebookEdit` | basename of `tool_input.file_path` |
| `Grep` `Glob` | `tool_input.pattern` |
| `WebFetch` | hostname of `tool_input.url` (`''` if it does not parse) |
| `WebSearch` | `tool_input.query` |
| other | `''` |

### 3.4 `parseCodexCommand(command, cwd, home) -> CodexJob | null`

1. Tokenize like a POSIX shell: whitespace separates; single quotes literal; double quotes with `\"` and `\\`
   escapes; backslash escapes outside quotes. Operators `&&`, `||`, `;`, `|`, `&`, newline and redirections
   (`>`, `>>`, `2>&1`, `<`) end a simple command. No expansion of `$VAR`, backticks or globs. Cap input at 8 KiB.
2. In each simple command drop leading `NAME=value` words and one leading `bash`/`sh`/`env`. The first one whose
   command word has basename `codex.sh`, or basename `task.sh` together with a `--cwd` flag and a positional
   ending in `.md`, is the job. Only the first job in a command is tracked.
3. Flags, as both scripts parse them: `--tier`, `--model`, `--cwd`, `--effort` take one value; `--resume`,
   `--read-only` are booleans; the single positional is the prompt.
4. `tier`: `--model` value if it contains `sol` or `astra` (case-insensitive), else `--tier` for `codex.sh`, else `astra`.
5. `resultPath`: null if the prompt contains `$` or a backtick, or is relative while `cwd` is not absolute.
   Otherwise expand a leading `~/` with `home`, resolve against `cwd` with `path.posix.resolve`, and replace a
   trailing `.md` with `.result.json` (append `.result.json` if there is no `.md`), as `${prompt%.md}.result.json` does.

## 4. State

```js
const state = {
  schema: 1,
  epoch: 1765800000000,        // `now` when this state was first created; the client resets its cursors if it changes
  seq: 0,                      // +1 on every reduce that changes anything the snapshot shows
  eventCount: 0,               // hook events received (not ticks, not ignored)
  day: '2026-12-15',           // dayKey(now) in America/Toronto at the last reduce
  next: { run: 1, effect: 1, log: 1, entry: 1 },   // counters for 'r1', effect ids, 'l1', 'e1'

  sessions: {                  // keyed by sid
    'sess-abc': {
      sid: 'sess-abc', project: 'crew-cottage',     // project is fixed at the first event that has a cwd
      cwd: '/Users/x/Fun/crew-cottage',             // first cwd seen; never sent to the browser
      title: '', firstAt: 0, lastAt: 0,
      busy: true,              // true from prompt or main-thread tool activity until turn.end
      ended: false,
      tool: null,              // main thread's current tool: { id, name, short, detail, at } | null
      alert: null              // { kind, message, at } | null
    }
  },

  runs: {                      // keyed by run id; open and recently closed runs
    r7: {
      id: 'r7', kind: 'agent',                 // 'agent' | 'visitor' | 'codex'
      actor: 'builder', label: 'Builder',      // label: roster label, the visitor's agent type, or 'Astra'/'Sol'
      agentType: 'crew:builder',               // '' for codex
      sid: 'sess-abc', project: 'crew-cottage',
      origin: 'launch',                        // 'launch' (PreToolUse seen) | 'orphan' (first seen some other way)
      from: 'kasey', parent: null,             // actor key and run id of the launcher (null parent = main thread)
      // launch half (swapped as one unit, see 6.2)
      toolUseId: 'toolu_1', title: 'Design the event model', background: null, launchedAt: 0,
      // agent half
      agentId: 'a1',
      state: 'working',                        // 'handed' | 'working' | 'lost' | 'done' | 'failed'
      unconfirmed: false,                      // codex only: PostToolUse not seen yet
      round: 1,                                // +1 each time a finished subagent resumes
      startedAt: 0, lastEventAt: 0, finishedAt: null,
      tool: null,                              // { id, name, short, detail, at } | null
      toolCount: 0,
      alert: null,                             // { kind, message, at } | null
      handback: null,                          // text from SubagentHandback in the current round
      entryId: null,                           // history entry written for the current round
      note: '',                                // 'session ended', 'superseded', ...
      slot: null,                              // visitor only: 0 = seated at the hot desk, 1.. = standing beside it
      codex: null                              // codex only: { script, tier, resume, readOnly, promptName,
                                               //   resultPath, watch: boolean, gone: boolean, pendingError: '' }
    }
  },

  index: {                     // derived; rebuilt on load, never persisted
    tool:  { 'sess-abc|toolu_1': 'r7' },       // sid + '|' + tool_use_id
    agent: { 'sess-abc|a1': 'r7' }             // sid + '|' + agent_id
  },

  history: {                   // keyed by actor ('visitor' is one shared key); newest first; HISTORY_MAX each
    builder: [{
      id: 'e12', runId: 'r7', round: 1, actor: 'builder', label: 'Builder',
      sid: 'sess-abc', project: 'crew-cottage', title: 'Design the event model',
      startedAt: 0, finishedAt: 0, day: '2026-12-15',
      ok: true, reason: '',                    // reason: '', 'error', 'interrupted', 'no result', 'status 1'
      output: '...',                           // <= OUTPUT_MAX; null beyond the newest FULL_OUTPUT_KEEP entries
      excerpt: '...',                          // first EXCERPT_MAX chars, always kept
      truncated: false, rank: 2,               // output source rank, see 6.4
      meta: { threadId: '', touchedFiles: [] } // codex only; <= 50 names of <= 200 chars
    }]
  },
  board: { day: '2026-12-15', counts: { builder: 3 } },   // ok entries finished today; reset at the day boundary

  log: [                       // today's log, newest first, LOG_MAX; cleared at the day boundary
    { id: 'l40', at: 0, kind: 'done', actor: 'builder', sid: 'sess-abc', project: 'crew-cottage',
      text: 'Builder finished "Design the event model"' }   // kind: handoff|start|done|failed|lost|revived|
  ],                                                        //       alert|visitor|session|dropped
  effects: []                  // ring of EFFECTS_MAX, oldest first; see 5.1; not persisted
}
```

## 5. Snapshot

`snapshot(state, now)` is pure. It is sent as SSE `event: state` and returned by `GET /api/state`. It carries no
full outputs, paths or `cwd`.

```js
const snapshot = {
  version: 1, epoch: 1765800000000, seq: 412, now: 1765800123456, day: '2026-12-15', eventCount: 388,
  kasey: {
    status: 'working',                         // 'alert' if any session alert, else 'working' if any busy, else 'idle'
    sessions: [{                               // not ended, and (lastAt within SESSION_ACTIVE_MS or has open runs),
      sid: 'sess-abc', project: 'crew-cottage', title: '',   // or ended with open codex runs; oldest first
      status: 'busy',                          // 'busy' | 'idle'
      tool: { name: 'Bash', short: 'Bash', detail: 'git', at: 0 }, // or null; `at` is when the call started
      openRuns: 2, alert: null,                // { kind, message, at } | null
      lastAt: 0                                // the session's newest event, its agents' included
    }]
  },
  actors: [{                                   // the six crew and codex, in roster order
    key: 'researcher', label: 'Researcher',    // codex: distinct labels of open runs in start order joined ' + ',
                                               //        e.g. 'Astra', 'Astra + Sol'; 'Codex' when idle
    status: 'working',                         // first match over open runs: 'working', 'handed', 'lost', else 'idle'
    count: 2,                                  // open runs (handed, working, lost); the client shows 'x2' when >= 2
    alert: null,                               // newest alert among its runs, or null
    bubble: { tool: 'WebSearch', detail: 'http hooks', text: '' },  // from the open run with the newest lastEventAt;
                                               // tool null and text 'lost track' when status is 'lost'; null when idle
    runs: [{ id: 'r7', sid: 'sess-abc', project: 'crew-cottage', label: 'Researcher', title: '...',
             state: 'working', round: 1, startedAt: 0, lastEventAt: 0,
             tool: null, toolCount: 3, alert: null, note: '' }],     // open runs, oldest first
    today: 3,                                  // board.counts[key] || 0
    latest: { id: 'e12', title: '...', at: 0, ok: true, excerpt: '...' }   // newest history entry, or null
  }],
  visitors: [{                                 // visitor runs in 'handed' or 'working', by slot
    runId: 'r9', slot: 0, label: 'Explore', project: 'crew-cottage', title: '...',
    state: 'working', lastEventAt: 0, tool: null, alert: null
  }],
  board: {
    day: '2026-12-15', total: 7,
    rows: [{ actor: 'builder', label: 'Builder', count: 3,          // crew, codex, then 'visitor' ('Visitors')
             tasks: [{ id: 'e12', title: '...', label: 'Builder', project: '...', at: 0, ok: true, durationMs: 0 }] }]
  },                                           // tasks = history entries with day === state.day, newest first
  log: [],                                     // newest 100
  effects: []                                  // the whole ring
}
```

`GET /api/history?actor=<key>` returns `{ actor, entries }` with the history entries of that actor as stored
(`output` or null, `excerpt`, `meta`). The panel fetches it when an actor is selected and when a `done` effect
names the selected actor. Unknown actor: `{ actor, entries: [] }`.

### 5.1 Effects

One-shot. Each has `id` (from `next.effect`, increasing, persisted so ids never go backwards after a restart) and `at`.

| `t` | Fields | Emitted when |
|---|---|---|
| `handoff` | `runId`, `from` (actor key), `to` (actor key), `slot` (visitors) | a run is created by `agent.call` pre or `codex.call` pre |
| `enter` | `runId`, `slot`, `label` | a visitor run is created (before its `handoff`, if any) |
| `leave` | `runId`, `slot`, `label` | a visitor run leaves `handed`/`working` (done, failed, lost, dropped) |
| `done` | `runId`, `actor`, `label`, `ok`, `entryId` | a run reaches `done` or `failed` and a history entry is written |
| `alert` | `target` (`'kasey'` or actor key), `runId` or null, `sid`, `kind` | an alert is set on a target that had none, or its kind changes |
| `footstep` | `who` (`'kasey'` or `'visitor'`), `cause` (id of the effect it accompanies) | right after `handoff` with `from === 'kasey'`, `enter`, `leave` |

Client cursor rules: keep `lastEffectId` and `epoch` in memory. On the first snapshot of every connection (after
page load, and after each reconnect of the event stream), or when `epoch` changes, set `lastEffectId` to the
largest id present (never lower than it already is) and play nothing. Afterwards play effects with
`id > lastEffectId` and `snapshot.now - at <= EFFECT_TTL_MS`, in id order, then advance the cursor.

Why the first snapshot of a reconnect is treated like a page load: without it, a page that was away for less than
`EFFECT_TTL_MS`, or a phone that wakes just after something happened, would play a chime, confetti or a handoff
walk for an event it did not see happen, on top of a room that already shows the result. `effectsCursor(cursor,
snapshot, ttl, first)` in `public/anim.js` takes the flag from `createStream` in `public/companion.js`, which
also drops, unread, the frames a suspended page still had queued behind its old stream. The scene itself needs
no such rule: it is rebuilt from each snapshot, so people are simply where the snapshot says.

## 6. Run state machine

### 6.1 Resolving the run an event belongs to

`resolveAgentRun(state, sid, agentId, agentType)` is used by `agent.start`, `agent.stop`, and by `tool` and
`notify` events with `agent` set:

1. `index.agent[sid|agentId]` if present.
2. Else the oldest run in the same `sid` with `kind` agent or visitor, the same `agentType`, `origin: 'launch'`,
   `agentId: null`, and state `handed`, `working` or `lost`. Bind `agentId` to it and index it. (First come,
   first bound; 6.2 corrects a wrong guess.)
3. Else none. The caller creates an orphan run or ignores, per the table.

If step 1 misses and `agentType` is empty, the event is ignored (internal agent).

### 6.2 `agent.call` post: binding `tool_use_id` to `agentId`

`T` = `index.tool[sid|toolUseId]`, `G` = `index.agent[sid|agentId]` (either may be missing).

| T | G | Action |
|---|---|---|
| run | missing | set `T.agentId`, index it |
| run | same run | nothing |
| run | other run, `origin: 'orphan'` | merge: `T` takes G's agent half (`agentId`, `state`, `tool`, `toolCount`, `alert`, `handback`, `lastEventAt`, `finishedAt`, `entryId`, `round`); delete `G`; reindex |
| run | other run, `origin: 'launch'` | swap the launch halves (`toolUseId`, `title`, `background`, `launchedAt`, `from`, `parent`) of `T` and `G`; reindex `index.tool`; set the `title` of any history entry with `runId` of either run to its new title. The run holding `agentId` is now the event's run. |
| missing | run | set `G.toolUseId`, index it; fill `G.title` if empty |
| missing | missing | create a run (`origin: 'orphan'`, with both ids), no `handoff` effect |

Then apply the transition for `status` to the event's run. `status: 'other'` only binds.

### 6.3 Transitions

Every event that resolves to a run sets `lastEventAt = now` on it and on each ancestor through `parent`, and
clears the run's `alert` (except the `notify` that sets it). `-` means the run does not exist yet.

Agent and visitor runs:

| From | Event | To | Also |
|---|---|---|---|
| - | `agent.call` pre, new `sid|toolUseId` | `handed` | `from`/`parent` from the event's `agent` (main thread: `kasey`/null). Effects: `enter` (visitor), `handoff`, `footstep`. Log `handoff`. Visitor gets the lowest free `slot`. |
| any | `agent.call` pre, known `sid|toolUseId` | same | nothing (duplicate) |
| - | `agent.start`, or `tool`/`notify` from an agent, no run from 6.1 | `working` | orphan run, title = label. Visitor: `enter`, `footstep`. No `handoff`. Log `start`. |
| - | `agent.stop`, no run from 6.1, crew type | `done` | orphan run created and completed in one step (6.4) |
| - | `agent.stop`, no run from 6.1, visitor type | - | ignored |
| `handed` | `agent.start`; `tool` from the agent; `agent.call` post `async_launched` | `working` | log `start` |
| `working` | `agent.start` (duplicate); `agent.call` post `async_launched` | `working` | |
| `working` | `tool` pre | `working` | `tool = {id: toolUseId, ...}`, `toolCount + 1`; `handback` stored if not null |
| `working` | `tool` post/fail | `working` | clear `tool` only if `tool.id === toolUseId` |
| `handed` `working` `lost` | `agent.stop`; `agent.call` post `completed` | `done` | 6.4. Effects `done` (+ `leave`, `footstep` for a visitor). Log `done`. |
| `handed` `working` `lost` | `agent.call` fail | `failed` | 6.4 with `ok:false`, `reason` `'interrupted'` if `interrupt` else `'error'`, output = `error` |
| `done` | `agent.stop`; `agent.call` post `completed` | `done` | upgrade the entry's output by rank only (6.4). No effect. |
| `done` | `agent.call` fail, same round | `failed` | entry becomes `ok:false`; `board.counts` minus 1 if the entry is from today. No effect. |
| `done` | `agent.start` | `working` | resume: `round + 1`, clear `tool`, `handback`, `entryId`, `finishedAt`; visitor gets a slot, `enter`, `footstep`. Log `revived`. No `handoff`. |
| `done` `failed` | `tool`; `agent.call` post `async_launched`/`other`; `notify` | same | nothing (late events never reopen a finished run) |
| `failed` | `agent.stop`; `agent.call` post `completed`; `agent.start` | `failed` | nothing |
| `lost` | `agent.start`; `tool`; `agent.call` post `async_launched` | `working` | log `revived`; visitor gets a slot, `enter`, `footstep`; un-end the session |
| `handed` | `tick`, `now - lastEventAt > UNCONFIRMED_MS` | removed | log `dropped`; `leave` for a visitor |
| `working` | `tick`, `now - lastEventAt > LOST_MS`, no `alert`, no open child run | `lost` | log `lost`; `leave`, `footstep` for a visitor |
| `lost` | `tick`, `now - lastEventAt > LOST_PRUNE_MS` | removed | log `dropped` |
| `done` `failed` | `tick`, `now - finishedAt > DONE_LINGER_MS` | removed | index entries removed too |
| `handed` `working` | `session.end` | `lost` | `note: 'session ended'`; log `lost`; `leave` for a visitor |

Codex runs:

| From | Event | To | Also |
|---|---|---|---|
| - | `codex.call` pre, new `sid|toolUseId` | `working` | `unconfirmed: true`, `launchedAt = now`, `title` = `promptName` (+ ` (resume)`, ` (read-only)`), `label` = `job.label`, `codex.watch = resultPath !== null`. First, every open codex run with the same non-null `resultPath` is removed with log `dropped` and note `superseded`. Effects `handoff`, `footstep`. |
| - | `codex.call` post, unknown `sid|toolUseId` | `working` | orphan, `unconfirmed: false`, `launchedAt = now - 5000` if `background`, else `now - (durationMs ?? 600000)`; then as the next two rows |
| `working` | `codex.call` post, `background` | `working` | `unconfirmed: false` |
| `working` | `codex.call` post, not `background` | `working`, or `done` | `unconfirmed: false`. If `codex.watch`: `codex.gone = true` (the watcher settles it). Else `done` with output `fallbackReport` or `'Report not captured (result path unknown).'` |
| `working` `lost` | `codex.call` fail | `working`, or `failed` | if `codex.watch`: `gone = true`, `pendingError = error`. Else `failed` with output `error`, reason `'error'`. Unknown `toolUseId`: create, then the same. |
| `working` `lost` | `codex.result` `done` | `done` | 6.4: output = `report`, `finishedAt = mtimeMs ?? now`, `meta` |
| `working` `lost` | `codex.result` `failed` | `failed` | output = `report` or `'Codex failed with status N and no report.'`, reason `'status N'` or `'invalid result'` |
| `working` `lost` | `codex.result` `missing` | `failed` | output = `pendingError` or `'No result file was written.'`, reason `'no result'` |
| `working` | `turn.end` with a shell whose `resultPath` equals the run's: `running` | `working` | `lastEventAt = now` |
| `working` `lost` | same, `exited` | same | `codex.gone = true`; a run with `watch: false` goes `done` with `'Report not captured (result path unknown).'` |
| `working` | `tick`, `unconfirmed` and `now - launchedAt > UNCONFIRMED_MS` | removed | log `dropped` (the Bash call never ran) |
| `working` | `tick`, `now - lastEventAt > CODEX_LOST_MS` | `lost` | log `lost` |
| `lost` | `tick`, `now - lastEventAt > LOST_PRUNE_MS` and (`!watch` or past `WATCH_MAX_MS`) | removed | |
| `done` `failed` | any `codex.*` | same | nothing |
| any | `session.end` | same | Codex runs are not touched; the watcher decides |

Session and Kasey:

| Event | Effect on the session |
|---|---|
| any event with a new `sid` | create the session (`firstAt`, `project`, `cwd`); log `session` |
| any event | `lastAt = now`, `ended = false` |
| `prompt` | `busy = true`, `title` if non-empty, clear `alert` |
| `tool` from the main thread | `busy = true`; pre sets `tool`; post/fail clears it if the id matches; clear `alert` |
| `agent.call`, `codex.call` from the main thread | `busy = true`; clear `alert` (a permission prompt for a call arrives after its pre, so the pre never clears its own prompt) |
| `tool` post/fail from any actor in the session | also clears a session `alert` of kind `permission_prompt` or `elicitation_dialog` |
| `turn.end` | `busy = false`, `tool = null`, clear `alert` |
| `notify` `alert:false` | clear a session `alert` of kind `elicitation_dialog` |
| `session.end` | `ended = true`, `busy = false`, `tool = null`, `alert = null`; log `session` |
| `tick` | delete a session with no open runs when `ended`, or when `now - lastAt > SESSION_PRUNE_MS` |

Alerts (`notify` with `alert:true`):

| Target | Rule |
|---|---|
| a run | `agent` is set and 6.1 finds or creates an open run: `run.alert = {kind, message, at}` |
| a run | `agent` is null, `agentType` is non-empty, and the session has exactly one open run with that `agentType`: that run |
| the session (shown on Kasey) | everything else, including a run that is `done`/`failed` |

An `alert` effect and an `alert` log line are emitted only when the target had no alert or a different kind.
Alerts are cleared by the rows above, by any event resolved to the run, and when the run or session closes.

`tick` also handles the day boundary: if `dayKey(now) !== state.day`, set `state.day` and `board.day`, empty
`board.counts` and `log`. Every other event runs the same check first. History is kept across days.

### 6.4 Completing a run

`complete(run, {ok, reason, output, rank, finishedAt, meta})`:

1. Output and rank: SubagentHandback message = 3, `last_assistant_message` = 2, `tool_response.content` = 1,
   Codex report = 3, error text = 1. On `agent.stop` the candidate is `run.handback` (rank 3) if non-empty, else
   the event's `output` (rank 2).
2. If `run.entryId` is null: create a history entry (`id` from `next.entry`, `day = dayKey(finishedAt)`),
   unshift it into `history[actor]`, trim to `HISTORY_MAX`, null the `output` of entries past
   `FULL_OUTPUT_KEEP`, and if `ok` and `day === state.day` add 1 to `board.counts[actor]`. Emit `done`.
3. If `run.entryId` exists (a second completion signal for the same round): replace `output`, `excerpt`,
   `truncated`, `rank` only when the new text is non-empty and its rank is higher. No effect, no count.
4. Set `state`, `finishedAt`, clear `tool` and `alert`. An empty output is stored as `''` and shown as "No report".

### 6.5 Edge cases

| Case | Behaviour |
|---|---|
| `agent.call` post `async_launched` before `SubagentStart` | 6.2 row 1 binds the id; the later `agent.start` finds it by index and is a no-op |
| `SubagentStop` before `agent.call` post `completed` (foreground) | stop completes with rank 2 or 3; the post only upgrades by rank, so nothing changes |
| `agent.call` post `completed` before `SubagentStop` | post completes with rank 1; the stop upgrades the output; one `done` effect |
| `agent.call` post `async_launched` after `SubagentStop` | binds ids only; the run stays `done` |
| a tool event arriving after its agent's stop | ignored for state; the run stays `done` |
| two parallel runs of one type bound in the wrong order | 6.2 swap; titles and history titles follow |
| every event delivered twice | each transition above is a no-op on repeat; exactly one of each effect. The one exception is `agent.start` on a `done` run, which is a resume by definition. |
| resumed subagent (`SubagentStart` again) | `done -> working`, `round + 1`; its next stop writes a new history entry and counts again |
| tool events from a subagent whose launch was never seen | orphan run, `working`, no `handoff`; completes normally |
| subagent launched by a subagent | `from`/`parent` point at the launcher; Kasey does not walk; the parent is not marked lost while the child is open |
| session ends with runs working | agent and visitor runs go `lost` ("lost track", note `session ended`); Codex runs keep being watched; the project stays in Kasey's bubble while a Codex run is open |
| event for an ended session | the session is un-ended; a `lost` run is revived or completed by the normal rows |
| server restart mid-run | runs are restored as saved; `index` is rebuilt; a `tick` at load time applies timeouts and the day boundary; watcher jobs are re-armed from `selectWatchJobs`; later events continue the run |
| Codex job finishes while the server is down | first poll after start sees a fresh valid result; `finishedAt` = the file's mtime, so it lands on the right day |
| `--resume` or a rerun of the same prompt | same `resultPath`: the new run supersedes an open older one; the old file cannot satisfy the new run because its mtime is before `launchedAt` |
| result path not resolvable | no watcher; the run ends on foreground post, on a `turn.end` that shows the shell exited, or goes `lost` |
| result file never written or left empty | `gone` set by post/fail/`turn.end` gives `missing` after two polls; otherwise `lost` at `CODEX_LOST_MS` and `missing` at `WATCH_MAX_MS` |
| more than `MAX_RUNS` / `MAX_SESSIONS` | evict the oldest `done`/`failed`, then `lost`, then `handed` run; the oldest ended or idle session without open runs |

## 7. Modules

Pure unless marked. Nothing in `normalize`, `reducer`, `snapshot`, `redact`, `time` reads the clock, the
filesystem, `process.env`, `os` or `Math.random`.

```js
// lib/constants.js
module.exports = { LOST_MS, CODEX_LOST_MS, /* ... section 1 */ }

// lib/time.js
dayKey(ms) -> 'YYYY-MM-DD'        // one cached Intl.DateTimeFormat('en-CA', { timeZone: TZ, year, month, day })

// lib/normalize.js
normalize(payload, env /* { home, device } */) -> Ev   // device: hub mode only, see DEVICES.md
parseCodexCommand(command, cwd, home) -> CodexJob | null
tokenize(command) -> string[][]   // simple commands, each a list of words
actorOf(agentType) -> { actor, kind, label } | null
clean(value, max, opts) -> string
textOf(value) -> string

// lib/reducer.js
initialState(now) -> State
reduce(state, ev, now) -> State   // never mutates `state` (copy the branches it touches; tests deep-freeze the input)
                                  // never throws: an unexpected shape returns `state` unchanged
selectWatchJobs(state) -> Array<{ runId, resultPath, launchedAt, gone }>   // codex runs, working|lost, watch:true

// lib/snapshot.js
snapshot(state, now) -> Snapshot
historyFor(state, actor) -> { actor, entries }

// lib/codex-watcher.js
inspectResult(job, file, memo, now) -> { result: null | CodexResultFields, memo }       // pure
//   file: null | { size, mtimeMs, text: string|null }      memo: { sig: string, gonePolls: number }
createCodexWatcher({ fs, now, setTimer, clearTimer, intervalMs, onResult }) -> {        // side effects via deps only
  sync(jobs),        // replace the job list; keeps memo for jobs that stay; starts/stops the timer as needed
  poll(),            // async; one pass over all jobs; calls onResult(ev) for each finished job and drops it
  stop()
}
//   fs: { stat(path) -> Promise<{ size, mtimeMs }>, readFile(path, maxBytes) -> Promise<string> }; ENOENT = null file

// lib/store.js
serialize(state, now) -> string                                   // pure; { schema, savedAt, state } without index, effects
deserialize(text, now) -> { state, recovered: null | 'corrupt' | 'schema' }   // pure; validates, rebuilds index,
                                                                  // then reduce(tick) at `now`
createStore({ dir, fs, now, setTimer, clearTimer, debounceMs, maxWaitMs }) -> {   // side effects via deps only
  load() -> Promise<State>, save(state), flush() -> Promise<void>, appendRaw(line) -> Promise<void>
}

// lib/redact.js
createRedactor({ home }) -> (payload) -> payload    // deterministic for a given sequence of payloads

// lib/state.js  (keeps the scaffold's interface so server.js changes little)
createState({ home, dir, now, timers, fs }) -> {
  init() -> Promise<void>,        // store.load, watcher.sync, start tick
  applyEvent(payload),            // enqueue: appendRaw, normalize, reduce, save, watcher.sync, notify
  snapshot(), history(actor),
  onChange(listener),             // called at most once per 50 ms (trailing) with nothing; the server then broadcasts
  close() -> Promise<void>        // stop timers, watcher.stop, store.flush
}
```

### 7.1 `inspectResult` rules, in order

1. `now - job.launchedAt > WATCH_MAX_MS`: `missing`, why `timeout`.
2. `fresh` = file exists and `mtimeMs >= job.launchedAt`. The shell reads `text` only when `fresh` and `size > 0`.
3. `fresh`, `size > 0`, `text` parses to a non-null object `r`: outcome `done` when `r.status` is `0`, null or
   missing, else `failed`. `status` = `r.status` if a number; `threadId` = `clean(r.threadId)`;
   `report` = `clean(String(r.rawOutput ?? '').trim(), OUTPUT_MAX, multiline)`; `touchedFiles` = string items of
   `r.touchedFiles`, basenames kept with one parent directory, capped 50 x 200. (The companion writes
   `{status, threadId, rawOutput, touchedFiles, reasoningSummary}`; the scripts print `threadId` and `rawOutput`.)
4. `fresh`, `size > 0`, not valid JSON: if `memo.sig === size + ':' + mtimeMs` (unchanged since the last poll),
   `failed` with `report` = the text and why `invalid result`; else store the sig and stay pending.
5. Otherwise pending. If `job.gone`: `memo.gonePolls + 1`; at 2, `missing`, why `no result`.

`poll()` on a `stat`/`readFile` error other than ENOENT treats the file as missing for that pass.

### 7.2 Persistence

| Item | Rule |
|---|---|
| Directory | `CREW_COTTAGE_HOME`, else `~/.crew-cottage`; created `0700`; files `0600` |
| File | `state.json` = `{ "schema": 1, "savedAt": ms, "state": {...} }` |
| Write | serialize, write `state.json.tmp`, `fsync`, `rename` over `state.json`. One write at a time; a save during a write runs after it with the newest state. |
| Debounce | `save` schedules a write `SAVE_DEBOUNCE_MS` after the last call, no later than `SAVE_MAX_WAIT_MS` after the first unsaved change; `flush` on `close`, `SIGINT`, `SIGTERM` |
| Missing file | `initialState(now)` |
| Unparseable or wrong top-level shape | rename to `state.corrupt-<ms>.json` (keep the newest 3), start from `initialState(now)`, log one line to stderr |
| `schema` not 1 | rename to `state.schema-<n>-<ms>.json`, start fresh (migrations slot in here later) |
| Field validation | `deserialize` drops runs, sessions, entries and log lines that fail type checks or `ID_RE`, re-caps every string, clamps counters to at least max id + 1, sets `effects = []`, rebuilds `index` |
| Raw log | `raw-events.jsonl`, one `{"receivedAt": ISO, "payload": {...}}` per line (as the scaffold writes), appended in order, rotated at `RAW_ROTATE_BYTES`. Off by default; `CREW_COTTAGE_RECORD=1` turns it on. |

### 7.3 What `server.js` wires

| Piece | Wiring |
|---|---|
| Start | `createState({ home: os.homedir(), dir, now: Date.now, timers: { setTimeout, clearTimeout, setInterval, clearInterval }, fs: realFs })`, `await init()`, then listen on `127.0.0.1` |
| `POST /hook` | reply `200` with an empty body (`Content-Length: 0`) as soon as the body is read, never a JSON body (Claude Code parses a 2xx JSON body as hook output); then `state.applyEvent(payload)`. Body cap 1 MiB. Require `Content-Type: application/json`; reject when an `Origin` header is present. |
| All routes | reject unless `Host` is `127.0.0.1:<port>` or `localhost:<port>` |
| Hub mode | off unless `config.json` enables it; then a second loopback listener with its own checks. See [DEVICES.md](DEVICES.md#how-it-is-built). |
| Event order | `applyEvent` runs through one promise chain so events reduce in arrival order. For a `codex.call` pre whose `resultPath` matches an open run, the chain awaits `watcher.poll()` before reducing, so the older run's result is read before the script truncates it. |
| Watcher | `onResult: ev => enqueue(reduce)`; `watcher.sync(selectWatchJobs(state))` after every reduce |
| Tick | every `TICK_MS`: `reduce(state, {t:'tick'}, now())` |
| `GET /events` | SSE; send `snapshot()` on connect and on each `onChange` |
| `GET /api/state`, `/api/roster`, `/api/history?actor=` | JSON |
| Shutdown | `state.close()` |

`test/server.test.js` needs its `/hook` response and `lastEvent` assertions updated (`eventCount` stays in the snapshot).

## 8. Client safety

All snapshot strings are untrusted. The client sets text with `textContent` or canvas `fillText` only, never
`innerHTML`, and never builds URLs, class names or attribute values from them (actor keys used as lookup keys
are checked against the roster). History output is shown in a `<pre>` through `textContent`.

## 9. Animation contract

The renderer is a function of two inputs. Steady poses come from the snapshot only, so a reload or
`prefers-reduced-motion` shows the right scene with no animation. Effects add transient sequences on top.

From the snapshot:

| Thing | Rule |
|---|---|
| Crew and Codex place | `status` `idle`: standing at their own side of the octagon meeting table, facing the middle. Any other status: at their own desk |
| Crew and Codex pose | at the desk: `handed` paper on the desk; `working` typing; `lost` slumped with "lost track" |
| Bubble | `bubble.tool` + `bubble.detail`, or `bubble.text`; "thinking" when `working` with no tool |
| Badge | `x<count>` when `count >= 2`; Codex name plate = `label` |
| Alert mark | actor `alert`, or `kasey.sessions[].alert` on Kasey |
| Kasey | standing in the hole in the middle of the meeting table; bubble lists `kasey.sessions[].project` (unique, in order), each marked busy/idle/alert |
| Visitors | present exactly when listed in `visitors`; `slot` 0 sits at the hot desk, slots 1 to 3 stand beside it, more show as `+N` |
| Bubble, badge, helper | shown only while the crew member is at the desk; the alert mark shows wherever they are |
| Board and panel | `board`, `log`, `actors[].latest`; full output from `/api/history` |

From effects, as data in `public/anim.js` (no logic in the table; the player interprets it):

```js
export const sequences = {
  handoff: { when: e => e.from === 'kasey',
             // Target at the table (or a visitor at the gate): Kasey stays in the hole, turns to that side
             // and gives. Target already at its desk: he walks out through the gate, gives, and walks home.
             steps: [ { who: 'kasey', do: 'walk', to: e => e.to === 'visitor' ? 'hotdesk:' + e.slot : 'desk:' + e.to,
                        unless: 'the target is at the table' },
                      { who: 'kasey', do: 'give', ms: 400 },
                      { who: 'kasey', do: 'walk', to: () => 'home' } ],
             hold: e => e.runId,        // the target keeps its previous pose until the 'give' step ends
             sound: 'paper' },
  enter:   { steps: [ { who: e => 'visitor:' + e.runId, do: 'walk', from: () => 'door', to: e => 'wait:' + e.slot },
                      // waits at the gate for Kasey's handoff, if one is queued for this run
                      { who: e => 'visitor:' + e.runId, do: 'walk', to: e => 'hotdesk:' + e.slot } ],
             hold: e => e.runId },      // the visitor is drawn by the sequence until it sits
  leave:   { steps: [ { who: e => 'visitor:' + e.runId, do: 'walk', from: e => 'hotdesk:' + e.slot, to: () => 'door' } ],
             ghost: true },             // the visitor is gone from the snapshot; the sequence draws it until the door
  done:    { steps: [ { who: e => e.actor === 'visitor' ? 'visitor:' + e.runId : e.actor, do: 'celebrate', ms: 1500 } ],
             sound: e => e.ok ? 'chime' : 'thud' },
  alert:   { steps: [ { who: e => e.target, do: 'bounce', ms: 600 } ], sound: 'bell' },
  footstep:{ sound: 'steps' }           // sound only; plays for the length of the walk it accompanies (`cause`)
}
```

| Rule | Detail |
|---|---|
| Queues | one queue per `who`; Kasey's handoffs play in id order; if more than 3 are waiting, the oldest are skipped (pose jumps to the snapshot) |
| Handoff with `from !== 'kasey'` | Kasey does not move; the paper just appears |
| Table and desk | not an effect: when a crew member's shown status leaves `idle` it walks from its side of the table to its desk (carrying the paper) and sits; when it returns to `idle` it finishes any hop or puff at the desk, then walks back. A change of mind part way turns it round on the spot. A crew member first seen busy is already at the desk |
| Footsteps | one `footstep` sound per 250 ms at most while Kasey, a visitor or a crew member is walking |
| Reduced motion | skip every `steps`, `hold` and `ghost`, and every walk: crew are placed at the table or the desk, Kasey in the hole, visitors at the hot desk; sounds still play unless muted |
| Stale or replayed effects | never played (5.1 cursor and `EFFECT_TTL_MS`) |
| Unknown effect type | ignored |

### 9.1 The pets

Khione (the cat) and Oreo (the dog) are the page's own: nothing about them is in the snapshot, and
the server knows nothing of them. The model (`scene.roam`, "Pets on the move" in `public/anim.js`)
says where each is, what it is doing and which frame shows; the renderer draws that and decides
nothing. Everything follows from the scene's own time and what the scene already holds, so the same
minutes always play the same way.

| Rule | Detail |
|---|---|
| Khione's outings | one in every five minutes of scene time, starting 120 to 170 s into them (`catTripAt`, a hash of the cycle's number). One stop of 70 to 100 s, or in every third outing or so two of 45 to 55 s; she turns for home 125 s after leaving at the latest, so she is out of her bed about a third of the time |
| Where she goes | settled as she leaves each place (`catPick`): the desk of whoever has sat working longest (the oldest open run's `startedAt` when the snapshot has one, else how long the scene has seen them sitting), two times in three at once and otherwise as her second stop; else under a window, on the rug by the table or on the hot desk. Never the same kind of place twice in one outing |
| On a desk | she walks to the floor at the desk's left end, hops up, sits, and after 5 s curls up asleep; she wakes a little before she leaves. Drawn on the desk top, in front of the desk and behind bubbles and name plates |
| Oreo and Kasey | when Kasey's handoff walk begins (`job.phase` `out`) and Oreo has lain for 45 s, he follows: two tiles behind along the way Kasey went, sitting down near by when Kasey stops, back behind him, and home when Kasey steps into the gate |
| Oreo and the others | a visitor coming in at the door is a chance (one in two), a crew member setting off back to the table another (one in three): he trots to within two tiles, walks behind, sits a moment beside them when they arrive, and goes home. 40 s at most |
| Where pets walk | where people may (`isBlocked`), less the hole in the table, its gate and the door. People's paths never take a pet into account |
| Where pets settle | never where someone stands (the table's sides, the gate and the tile outside it, the waiting places, each desk's standing tile, the hot desk's places, the door), never on a desk's name plate (the seat's row and the one below, two tiles either way), never under the bubble of a desk in use, never beside a visitor's name, never on the other's place |
| Petting | `{ t: 'pet', who: 'cat' or 'dog' }`, an effect the page makes itself on a click, a tap or the panel's button: 1.8 s of the happy frame (hearts and a slow blink; wag and pant). A walking pet stops for it |
| The demo's cue | `{ t: 'stroll', who: 'cat', stay }` in a demo frame's `cues` sends Khione out at once, to the longest-working desk if there is one. No server sends it |
| Reduced motion, `?calm=1` | both pets are in their places, still. Petting shows one still frame |

## 10. Test plan

`node --test`. No real timers, clock or home directory: the harness injects them.

Fixture lines (`test/fixtures/<name>.jsonl`), one JSON object per line, `at` in ms from
`T0 = Date.parse('2026-01-15T15:00:00Z')` (10:00 in Toronto):

```
{"at": 0,    "payload": { ...hook payload... }}
{"at": 5000, "tick": true}
{"at": 6000, "file": {"path": "/home/user/s/job.result.json", "text": "{...}", "mtimeAt": 6000}}   // null text removes it
{"at": 6100, "poll": true}                         // await watcher.poll(), reduce its results
{"at": 7000, "restart": true}                      // state = deserialize(serialize(state)), watcher re-synced
```

`test/helpers/replay.js`: `replay(name) -> { state, snapshots, effects }` runs the lines through `normalize`,
`reduce`, a fake-fs watcher and `snapshot`, with `home = '/home/user'`. `effects` is every effect emitted, in
order. Fixtures are hand-written from the documented shapes first and marked `{"synthetic": true}` on line 1;
replace them with redacted recordings (section 12) as they become available.

| Fixture | Scenario | Assertions |
|---|---|---|
| `handoff-foreground` | prompt; Pre Agent `crew:writer`; SubagentStart; agent Pre/Post `Read`; SubagentStop; Post `completed` | after Pre: writer `handed`, effects `handoff` then `footstep`; after start: `working`; bubble shows `Read` + basename then clears; exactly one `done` effect; history output = `last_assistant_message` (rank 2 beats content); `today` = 1 |
| `handoff-background` | Pre; Post `async_launched`; SubagentStart; tools; main `Stop`; SubagentStop | still `working` after `Stop`; `done` only at SubagentStop; Kasey session `idle` after `Stop` |
| `handback` | agent Pre `SubagentHandback` with `message`; SubagentStop | output = handback message |
| `completed-first` | Post `completed` then SubagentStop | one `done`; output upgraded from content to last message; count 1 |
| `async-after-stop` | SubagentStop then Post `async_launched` | stays `done`; ids bound |
| `late-tool` | agent tool Post after SubagentStop | stays `done`, no bubble |
| `parallel-same-type` | two `crew:researcher` Pre; Start a1, a2; Post(tu1, a2), Post(tu2, a1); stops | `count` 2 while both open; after the posts each run's title matches its `tool_use_id`; two `done`, `today` 2 |
| `duplicates` | `handoff-foreground` with every line twice | same history, counts and effect list as the original |
| `two-sessions` | two `session_id`s in different `cwd`s, one run each | `kasey.sessions` has both projects; runs carry the right `project`; ending one leaves the other |
| `codex-background` | Pre Bash `"$CREW/scripts/codex.sh" /home/user/s/job.md --tier astra --cwd .` (bg); Post; file empty; poll; file valid `{status:0,threadId,rawOutput,touchedFiles}`; poll | codex `working`, label `Astra`; nothing on the empty poll; then `done`, output = `rawOutput`, `meta.threadId` set, `done` effect |
| `codex-stale-result` | old valid result with `mtimeAt` before the Pre; polls | not accepted until a file with `mtimeAt >= launch` appears |
| `codex-sol-task-sh` | `.../astra-build/scripts/task.sh spec.md --cwd wt --model sol` with a relative prompt | label `Sol`; `resultPath` resolved against `cwd` |
| `codex-failed-status` | result `{status:1, rawOutput:"..."}` | `failed`, reason `status 1`, not counted, listed in history with `ok:false`, `done` effect `ok:false` |
| `codex-foreground-fail` | Pre (fg); PostToolUseFailure with `error`; two polls, no file | `failed`, reason `no result`, output = the error |
| `codex-invalid-json` | file with non-JSON text, unchanged across two polls | pending after the first poll, `failed` `invalid result` after the second |
| `codex-resume` | job done; Pre again with `--resume`, same prompt; old file still present; new result | second run title ends `(resume)`; old result not reused; two history entries |
| `codex-superseded` | Pre; Pre again with the same prompt before any result | first run removed with log `dropped`; one open run |
| `codex-unresolvable` | prompt `$SCRATCH/job.md`, fg; Post | `watch:false`; `done` at Post with the fallback text |
| `codex-shell-exited` | bg job; `Stop` listing the shell `running`, later `completed`; two polls with an empty file | first `Stop` refreshes `lastEventAt`; then `failed` `no result` |
| `codex-outlives-server` | Pre; Post; `restart`; file valid; poll | job re-armed after restart; `done`; `finishedAt` = file mtime |
| `codex-lost` | bg job; ticks past `CODEX_LOST_MS`; result; poll | not lost at 31 min; `lost` after 120 min; then `done` |
| `notifications` | `permission_prompt` with no agent; main tool Post; `agent_needs_input` with `agent_id`; agent tool Pre; `idle_prompt`; prompt; `elicitation_dialog`; `elicitation_complete`; `auth_success` | alert on Kasey then cleared; alert on the agent's actor then cleared; each sets exactly one `alert` effect; a repeated notification adds none; `auth_success` ignored |
| `visitors` | Pre Agent `Explore`; start; tools; stop. Then two visitors at once | `enter`, `handoff`; listed in `visitors` with slot 0; on stop: `done`, `leave`, gone from `visitors`; history under `visitor` with label `Explore`; concurrent slots 0 and 1; slot 0 reused afterwards |
| `internal-agents` | SubagentStart/Stop and tool events with `agent_id` and `agent_type: ""` | no runs, no effects; session `lastAt` updated |
| `orphan` | agent tool events and SubagentStop for `crew:builder` with no launch; SubagentStop for an unseen `Plan` | builder orphan run `working`, no `handoff`; completes and counts; the `Plan` stop is ignored |
| `lost-revive` | run working; ticks to 31 min; tool event; ticks; stop | `lost` with bubble text `lost track`; `working` again; `done`. Second case: stop while `lost` goes straight to `done` |
| `lost-exemptions` | run with an alert; parent with an open child; ticks past 30 min | neither becomes `lost` |
| `unconfirmed` | Pre Agent with nothing after; ticks past 15 min | run removed; no history entry |
| `session-end` | SessionEnd with an agent run and a Codex run open; later SubagentStop | agent run `lost` (note `session ended`); Codex run still `working`; project still listed; the stop completes the run |
| `resume-subagent` | full run; SubagentStart again for the same agent; stop | `round` 2; two history entries; no second `handoff` |
| `agent-failure` | Pre; PostToolUseFailure with `is_interrupt`. Second case: SubagentStop then the failure | `failed`, reason `interrupted`; in the second case the count goes back to 0 and the entry is `ok:false` |
| `nested` | `crew:builder` launches `Explore` | visitor `from: 'builder'`; `handoff` has no Kasey `footstep` |
| `day-rollover` | done at 23:59 Toronto; tick at 00:01; done at 00:02 | counts reset to 0 then 1; log cleared; history has both entries with different `day` |
| `restart` | mid-run `restart` line between start and stop | run completes after restart; `seq` and effect ids keep increasing; `effects` empty right after the restart |
| `malformed` | `null`, `[]`, `"x"`, `{}`, wrong types for every field, `session_id: "__proto__"`, `tool_input: 7`, `background_tasks: "no"`, 200 KB strings, unknown `hook_event_name` | no throw; state unchanged except caps applied; no key outside the documented shape |
| `caps` | 60 completions for one actor with 30 000-char outputs; 600 log lines | history 50; 5 with `output` of 20 000 and `truncated:true`; the rest `output:null` with excerpts; log 500; snapshot log 100 |

Unit tests beside the fixtures:

| File | Covers |
|---|---|
| `test/normalize.test.js` | one case per row of 3.1; `actorOf`; `clean`; `textOf`; tool detail table |
| `test/codex-command.test.js` | quoting, `cd x && ...`, pipes and redirections, env prefixes, `bash script`, `--model` vs `--tier`, `~/`, relative paths, `$VAR` prompt, no prompt, look-alikes (`mycodex.sh`, `task.sh` without `--cwd`), 8 KiB cap |
| `test/reducer.test.js` | purity (deep-frozen input), determinism (same inputs, deep-equal outputs), every row of 6.2 and 6.3 not hit by a fixture |
| `test/codex-watcher.test.js` | `inspectResult` rules 1 to 5; `sync` keeps memo; `poll` with a fake fs; no timer needed |
| `test/store.test.js` | round trip; atomic write order with a fake fs (tmp, fsync, rename); debounce and max wait with fake timers; corrupt file set aside; schema mismatch; field validation; index rebuilt |
| `test/snapshot.test.js` | no `cwd`, paths or `output` in the snapshot; actor order; codex label joining; visitor slots |
| `test/redact.test.js` | section 12 rules; same keys and types before and after; ids stay equal where they were equal |
| `test/server.test.js` | empty `/hook` body; Host and Origin checks; SSE delivers a snapshot with `seq`; `/api/history` |

## 11. Assumptions to verify with the first recording

| Assumption | Where it matters | If wrong |
|---|---|---|
| Subagent events carry the parent's `session_id` | all indexes are per session | index by agent id alone |
| Background Bash `PostToolUse` fires at launch | Codex `unconfirmed` flag only | nothing else depends on it |
| A foreground Bash `PostToolUse` means the shell has exited | sets `gone` | drop that rule; rely on the result file and `CODEX_LOST_MS` |
| `background_tasks[].status` uses one of the listed words when a shell is over | `turn.end` liveness and `gone` | extend the pattern |
| `Notification` may carry `agent_id` | alerts on agents | all alerts land on Kasey |
| `PostToolUseFailure` fires for an interrupted or failed Agent call | `failed` state | the run goes `lost` instead |

## 12. Fixture recording and redaction

`node bin/record-fixtures.js [--in <raw-events.jsonl>] [--out test/fixtures/recorded] [--max N]`
reads raw lines, rewrites `receivedAt` to `at = T0 + (receivedAt - first receivedAt)` and passes each payload
through one redactor created for the file.

`createRedactor({ home })(payload)` walks the value recursively. Key names, nesting, array lengths and value
types never change. Rules for string values, first match wins:

| # | Applies to | Replacement |
|---|---|---|
| 1 | key matches `/key|token|secret|password|passwd|authorization|cookie|credential/i` (except `tool_use_id`) | `"<secret>"` |
| 2 | keys `session_id`, `tool_use_id`, `agent_id`, `agentId`, `id` | stable pseudonym by first appearance: `sess-1`, `toolu-1`, `agent-1`, `id-1` (equal inputs give equal outputs; `agent_id` and `agentId` share one numbering) |
| 3 | keys `hook_event_name`, `tool_name`, `notification_type`, `permission_mode`, `subagent_type`, `agent_type`, `status`, `reason`, `type`, `model`, `effort`, `isolation` | kept, after rule 8 |
| 4 | key `command` | if `parseCodexCommand` matches: `<script basename> <prompt path by rule 5> --tier <tier>` plus `--resume`, `--read-only`, `--cwd <path by rule 5>` when present. Otherwise: basename of the first word plus the words that match `/^--?[A-Za-z][\w-]*$/` (a `=value` suffix is cut). Everything else is dropped. |
| 5 | keys `cwd`, `transcript_path`, `agent_transcript_path`, `file_path`, `path`, `outputFile`, `notebook_path`, or any other value that starts with `/` or `~/` and has no whitespace | `home` prefix becomes `/home/user`; any `/Users/<name>/` or `/home/<name>/` becomes `/home/user/`; then rule 8 |
| 6 | key `content` whose value is an array of blocks | each block's string `text` becomes `"<redacted:N>"`; other block fields follow these rules |
| 7 | every other string, including `prompt`, `description`, `name`, `last_assistant_message`, `message`, `title`, `session_title`, `error`, `content`, `old_string`, `new_string`, `stdout`, `stderr`, `url`, `query`, `pattern` | `"<redacted:N>"`, N = original length in characters |
| 8 | secret scan on any string that survives | each match becomes `<secret>`: `sk-[A-Za-z0-9_-]{16,}`, `gh[pousr]_[A-Za-z0-9]{20,}`, `github_pat_[A-Za-z0-9_]{20,}`, `xox[abprs]-[A-Za-z0-9-]{10,}`, `AKIA[0-9A-Z]{16}`, JWTs (`eyJ…\.…\.…`), `Bearer\s+\S+`, PEM private key headers, and any run of 32 or more characters from `[A-Za-z0-9+_=-]` (this also rewrites UUIDs inside paths, which is fine: equal inputs stay equal) |

Numbers, booleans and null are unchanged. Unknown keys are kept and their string values fall under rule 5 or 7,
so new payload fields are redacted by default. The raw log itself is not redacted; it stays in the `0700` home
directory and is never served over HTTP.
