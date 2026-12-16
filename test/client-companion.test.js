// The phone companion's pure half (public/companion.js): who is waiting, the room in words,
// the stream that comes back after the page slept, and the wake lock setting.
const test = require('node:test')
const assert = require('node:assert/strict')
const { anim, actor, snapshot } = require('./helpers/client-scene')
const companion = require('../public/companion.js')
const { waitText, titleFor, clip, needsYou, glance, createStream, createWakeLock, NEEDS_LIMIT, MESSAGE_CHARS, STALE_MS, RETRY_MS, AWAKE_KEY } = companion

const NOW = 1_000_000
const ago = ms => NOW - ms
const alert = (ms, message = 'Claude needs your permission to use Bash', kind = 'permission_prompt') => ({ kind, message, at: ago(ms) })
const run = (id, fields = {}) => Object.assign({
  id, sid: 's1', project: 'crew-cottage · laptop', label: '', title: 'A task', state: 'working', round: 1,
  startedAt: ago(600000), lastEventAt: ago(30000), tool: null, toolCount: 0, alert: null, note: ''
}, fields)
const session = (sid, fields = {}) => Object.assign({
  sid, project: 'crew-cottage', title: '', status: 'idle', tool: null, openRuns: 0, alert: null, lastAt: ago(20000)
}, fields)
const crew = ['builder', 'writer', 'researcher', 'deep-researcher', 'artist', 'composer', 'codex']
const office = (fields = {}, more = {}) => snapshot(Object.assign({
  now: NOW, actors: crew.map(key => actor(key, Object.assign({ label: key[0].toUpperCase() + key.slice(1) }, fields[key])))
}, more))

test('how long: seconds, minutes, hours and days, and nothing for a time that is not known', () => {
  assert.deepEqual([0, 999, 1000, 59999, 60000, 3599999, 3600000, 3900000, 86399999, 86400000, 97200000, -5000].map(waitText),
    ['0 s', '0 s', '1 s', '59 s', '1 min', '59 min', '1 h', '1 h 5 min', '23 h 59 min', '1 d', '1 d 3 h', '0 s'])
  for (const value of [NaN, Infinity, undefined, null, '5000']) assert.equal(waitText(value), '')
  assert.equal(clip('  one\n two\t three  ', 20), 'one two three')
  assert.equal(clip('abcdefghij', 5), 'abcd…')
  assert.equal(Array.from(clip('🐈'.repeat(10), 4)).length, 4, 'cut between characters, not inside one')
  assert.equal(clip(42, 5), '')
})

test('the strip: who is waiting, on what project and device, with the words and the wait', () => {
  const view = office({
    builder: { status: 'working', count: 1, alert: alert(65000), runs: [run('r1', { label: 'Builder', alert: alert(65000) })] }
  })
  const needs = needsYou(view, NOW)
  assert.deepEqual(needs, {
    total: 1, more: 0, title: '(1) Crew Cottage',
    items: [{ id: 'r:r1', key: 'builder', who: 'Builder', project: 'crew-cottage · laptop', at: ago(65000),
      text: 'Claude needs your permission to use Bash', waited: '1 min' }]
  })
  // The wait is live: the same snapshot a while later.
  assert.equal(needsYou(view, NOW + 3600000).items[0].waited, '1 h 1 min')
  // Nothing waiting: no strip and the plain title.
  assert.deepEqual(needsYou(office(), NOW), { total: 0, more: 0, title: 'Crew Cottage', items: [] })
  for (const junk of [null, undefined, 7, 'x', [], { actors: 'no', kasey: 5, visitors: [null, 3] }, { actors: [null, { key: 5 }] }]) {
    assert.deepEqual(needsYou(junk, NOW), { total: 0, more: 0, title: 'Crew Cottage', items: [] })
  }
  assert.deepEqual([0, 1, 12, -1, 2.9, NaN].map(titleFor),
    ['Crew Cottage', '(1) Crew Cottage', '(12) Crew Cottage', 'Crew Cottage', '(2) Crew Cottage', 'Crew Cottage'])
})

test('the strip: sessions, every run of a desk and visitors, the longest wait first, capped with "+N more"', () => {
  const view = office({
    writer: { status: 'working', count: 2, alert: alert(5000), runs: [
      run('r2', { label: 'Writer', project: 'notes', alert: alert(40000, 'Second') }),
      run('r3', { label: 'Writer', alert: null }),
      run('r4', { label: 'Writer', project: 'blog · desktop', alert: alert(5000, 'Newest') })] },
    codex: { label: 'Astra + Sol', status: 'working', count: 1, alert: alert(90000, '', 'agent_needs_input'), runs: [
      run('r5', { label: 'Sol', alert: alert(90000, '', 'agent_needs_input') })] },
    // An alert on the desk with no run to hang it on (it should not happen) is still not lost.
    artist: { status: 'working', count: 0, alert: alert(1000, 'Orphan'), runs: [] }
  }, {
    kasey: { status: 'alert', sessions: [session('s1', { alert: alert(300000, 'Oldest', 'idle_prompt') }), session('s2')] },
    visitors: [{ runId: 'r9', slot: 0, label: 'Explore', project: 'crew-cottage', state: 'working', tool: null, alert: alert(20000, '', 'elicitation_dialog') },
      { runId: 'r10', slot: 1, label: '', project: 'p', state: 'working', tool: null, alert: alert(20000, 'Tie') }]
  })
  const all = needsYou(view, NOW, Infinity)
  assert.equal(all.total, 7)
  assert.equal(all.more, 0)
  assert.deepEqual(all.items.map(item => [item.id, item.key, item.who, item.project, item.text, item.waited]), [
    ['s:s1', 'kasey', 'Session', 'crew-cottage', 'Oldest', '5 min'],
    ['r:r5', 'codex', 'Sol', 'crew-cottage · laptop', 'Needs your input', '1 min'],
    ['r:r2', 'writer', 'Writer', 'notes', 'Second', '40 s'],
    ['r:r10', 'visitor', 'Visitor', 'p', 'Tie', '20 s'],
    ['r:r9', 'visitor', 'Explore', 'crew-cottage', 'Has a question for you', '20 s'],
    ['r:r4', 'writer', 'Writer', 'blog · desktop', 'Newest', '5 s'],
    ['a:artist', 'artist', 'Artist', '', 'Orphan', '1 s']
  ])
  // By default three, and the rest counted. The title counts them all.
  assert.equal(NEEDS_LIMIT, 3)
  const strip = needsYou(view, NOW)
  assert.deepEqual(strip.items.map(item => item.id), ['s:s1', 'r:r5', 'r:r2'])
  assert.equal(strip.more, 4)
  assert.equal(strip.total, 7)
  assert.equal(strip.title, '(7) Crew Cottage')
  // A new alert joins at the end: nothing already shown moves.
  view.actors[0] = actor('builder', { label: 'Builder', alert: alert(0), runs: [run('r11', { alert: alert(0) })] })
  assert.deepEqual(needsYou(view, NOW).items.map(item => item.id), ['s:s1', 'r:r5', 'r:r2'])
  assert.equal(needsYou(view, NOW, Infinity).items.at(-1).id, 'r:r11')
  // It clears when the alert does.
  view.kasey.sessions[0].alert = null
  assert.deepEqual(needsYou(view, NOW).items.map(item => item.id), ['r:r5', 'r:r2', 'r:r10'])
  assert.equal(needsYou(view, NOW).title, '(7) Crew Cottage')
})

test('the strip: notification text is one cut line of plain text, with words for a notification that has none', () => {
  const long = 'Which folder?\n\n' + 'x'.repeat(400)
  const markup = '<img src=x onerror=alert(1)> & "quotes" </li><script>alert(2)</script>'
  const view = office({
    builder: { alert: alert(1000, long), runs: [run('r1', { alert: alert(3000, long) })] },
    writer: { alert: alert(1000, markup), runs: [run('r2', { alert: alert(2000, markup) })] },
    artist: { alert: alert(1000, '', 'something_new'), runs: [run('r3', { alert: { kind: 'something_new', message: 7 } })] },
    composer: { alert: alert(1000, '   '), runs: [run('r4', { alert: alert(1000, '   ', 'toString') })] }
  })
  const [cut, raw, unknown, blank] = needsYou(view, NOW, Infinity).items.map(item => item.text)
  assert.equal(Array.from(cut).length, MESSAGE_CHARS)
  assert.match(cut, /^Which folder\? x+…$/)
  // The model hands the page the characters as they came: the page shows them with textContent
  // (see the panel tests), so nothing here is, or needs to be, HTML-escaped.
  assert.equal(raw, markup)
  assert.equal(unknown, 'Needs you')
  assert.equal(blank, 'Needs you')
  // An alert without a time sorts last and says no wait.
  const timeless = needsYou(view, NOW, Infinity).items.find(item => item.id === 'r:r3')
  assert.equal(timeless.at, null)
  assert.equal(timeless.waited, '')
  assert.equal(needsYou(view, NOW, Infinity).items.at(-1).id, 'r:r3')
})

test('the list for a narrow screen: a row for whatever is going on, with what, where and for how long', () => {
  const tool = (short, detail, ms) => ({ name: short, short, detail, at: ago(ms) })
  const view = office({
    builder: { status: 'working', count: 2, runs: [
      run('r1', { label: 'Builder', tool: tool('Bash', 'npm test', 185000), lastEventAt: ago(185000) }),
      run('r2', { label: 'Builder', project: 'garden', state: 'handed', startedAt: ago(4000), lastEventAt: ago(4000) })] },
    writer: { status: 'working', count: 1, runs: [run('r3', { label: 'Writer', lastEventAt: ago(61000) })] },
    researcher: { status: 'working', count: 1, runs: [run('r4', { label: 'Researcher', lastEventAt: ago(7000) })] },
    artist: { status: 'lost', count: 1, runs: [run('r5', { label: 'Artist', state: 'lost', lastEventAt: ago(7200000), note: 'session ended' })] },
    codex: { label: 'Astra', status: 'working', count: 1, alert: alert(12000), runs: [
      run('r6', { label: 'Astra', project: 'crew-cottage · desktop', tool: tool('Bash', 'codex', 500000), alert: alert(12000) })] }
  }, {
    kasey: { status: 'working', sessions: [
      session('s1', { status: 'busy', project: 'crew-cottage · laptop', openRuns: 3 }),
      session('s2', { status: 'busy', project: 'garden', tool: tool('Read', 'beds.md', 2000) }),
      session('s3', { status: 'busy', project: 'blog', lastAt: ago(95000) }),
      session('s4'), session('s5')] },
    visitors: [{ runId: 'r7', slot: 0, label: 'Explore', project: 'crew-cottage', state: 'working', lastEventAt: ago(9000), tool: tool('Grep', 'socketTest', 9000), alert: null },
      { runId: 'r8', slot: 1, label: '', project: 'garden', state: 'handed', lastEventAt: ago(1000), tool: null, alert: null }]
  })
  const list = glance(view, NOW, { waiting: ['researcher', 'composer'] })
  assert.deepEqual(list.rows.map(row => [row.id, row.key, row.state, row.who, row.project, row.doing, row.time]), [
    ['r:r6', 'codex', 'alert', 'Astra', 'crew-cottage · desktop', 'needs you', '12 s'],
    ['s:s1', 'kasey', 'working', 'Session', 'crew-cottage · laptop', 'waiting on 3 runs', ''],
    ['s:s2', 'kasey', 'working', 'Session', 'garden', 'Read beds.md', '2 s'],
    ['s:s3', 'kasey', 'working', 'Session', 'blog', 'thinking', '1 min'],
    ['r:r1', 'builder', 'working', 'Builder', 'crew-cottage · laptop', 'Bash npm test', '3 min'],
    ['r:r2', 'builder', 'handed', 'Builder', 'garden', 'handed over', '4 s'],
    ['r:r3', 'writer', 'working', 'Writer', 'crew-cottage · laptop', 'thinking', '1 min'],
    ['r:r4', 'researcher', 'working', 'Researcher', 'crew-cottage · laptop', 'waiting', '7 s'],
    ['r:r7', 'visitor', 'working', 'Explore', 'crew-cottage', 'Grep socketTest', '9 s'],
    ['r:r8', 'visitor', 'handed', 'Visitor', 'garden', 'handed over', '1 s'],
    ['r:r5', 'artist', 'lost', 'Artist', 'crew-cottage · laptop', 'lost track', '2 h']
  ])
  // Everybody else is one line.
  assert.deepEqual(list.idle, { crew: 2, sessions: 2, text: '2 at the table · 2 sessions idle' })
  // A tool with no start time (an older state file, the demo) falls back to the run's last event.
  const older = office({ writer: { runs: [run('r1', { tool: { name: 'Edit', short: 'Edit', detail: 'a.md' }, lastEventAt: ago(8000) })] } },
    { kasey: { status: 'working', sessions: [session('s', { status: 'busy', tool: { name: 'Read', short: 'Read' }, lastAt: undefined }),
      session('t', { status: 'busy', openRuns: 1, lastAt: ago(1) })] } })
  assert.deepEqual(glance(older, NOW).rows.map(row => [row.doing, row.time]),
    [['Read', ''], ['waiting on 1 run', ''], ['Edit a.md', '8 s']])
})

test('the list for a narrow screen: everybody idle is one line, and nonsense is no rows', () => {
  assert.deepEqual(glance(office(), NOW), { rows: [], idle: { crew: 7, sessions: 0, text: 'Everyone is at the table' } })
  const one = office({}, { kasey: { status: 'idle', sessions: [session('s')] } })
  assert.equal(glance(one, NOW).idle.text, 'Everyone is at the table · 1 session idle')
  const busy = office(Object.fromEntries(crew.map((key, i) => [key, { status: 'working', count: 1, runs: [run('r' + i)] }])))
  assert.equal(glance(busy, NOW).idle.text, 'Nobody is at the table')
  assert.equal(glance(busy, NOW).rows.length, 7)
  const five = office({ builder: { runs: [run('a')] }, writer: { runs: [run('b')] } })
  assert.equal(glance(five, NOW).idle.text, '5 at the table')
  for (const junk of [null, 5, 'x', [], {}, { actors: [null, 4, { key: '' }], visitors: 'x', kasey: { sessions: [null] } }]) {
    const list = glance(junk, NOW)
    assert.ok(list.rows.every(row => row.key === 'kasey'))
    assert.equal(list.idle.crew, 0)
  }
  // The demo's snapshots, which are made by hand, give rows too.
  const frames = require('../public/demo.js').build(NOW).frames
  assert.ok(frames.some(frame => glance(frame.snapshot, NOW).rows.length >= 3))
  assert.ok(frames.some(frame => needsYou(frame.snapshot, NOW).total === 1))
  for (const frame of frames) {
    for (const row of glance(frame.snapshot, NOW).rows) {
      assert.ok(row.who && row.doing && ['alert', 'working', 'handed', 'lost'].includes(row.state))
    }
  }
})

// ---- The stream ----

function harness(options = {}) {
  const { clock } = require('./helpers/clock')
  const time = clock(0)
  const sources = [], states = [], seen = []
  let probes = 0, unpaired = 0
  const office = { status: 200, hang: false }
  class Source {
    constructor() {
      this.readyState = 0
      this.closed = false
      this.listeners = {}
      sources.push(this)
    }
    addEventListener(name, fn) { this.listeners[name] = fn }
    close() { this.closed = true; this.readyState = 2 }
    // What the browser does to it.
    open() { this.readyState = 1; this.onopen?.() }
    fail() { this.readyState = 0; this.onerror?.() }
    frame(value) { this.listeners.state?.({ data: typeof value === 'string' ? value : JSON.stringify(value) }) }
  }
  const stream = createStream({
    open: () => new Source(),
    probe: () => {
      probes++
      if (office.hang) return new Promise(() => {})
      return office.status === 0 ? Promise.reject(new Error('offline')) : Promise.resolve(office.status)
    },
    timers: time.timers,
    onState: state => states.push(state),
    onSnapshot: (value, first) => (options.onSnapshot ?? ((v, f) => seen.push([v, f])))(value, first),
    onUnpaired: () => unpaired++
  })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  return {
    stream, sources, states, seen, office, time, settle,
    get last() { return sources.at(-1) },
    get probes() { return probes },
    get unpaired() { return unpaired }
  }
}

test('the stream: connected, then "reconnecting" with longer and longer waits, then connected again', async () => {
  const h = harness()
  assert.equal(h.stream.state, 'connecting')
  h.stream.start()
  assert.equal(h.sources.length, 1)
  h.last.open()
  h.last.frame({ seq: 1 })
  h.last.frame({ seq: 2 })
  assert.deepEqual(h.states, ['connected'])
  assert.deepEqual(h.seen, [[{ seq: 1 }, true], [{ seq: 2 }, false]])
  // A frame that is not JSON is dropped, and is not what "first" waits for.
  h.last.frame('{')
  assert.equal(h.seen.length, 2)

  // The stream drops. It closes the source itself (so the browser's own retry does not run
  // beside ours), says so, asks the office why, and tries again after a second.
  const first = h.last
  first.fail()
  assert.equal(first.closed, true)
  assert.deepEqual(h.states, ['connected', 'reconnecting'])
  assert.equal(h.stream.state, 'reconnecting')
  await h.settle()
  assert.equal(h.probes, 1)
  assert.equal(h.unpaired, 0)
  await h.time.advance(RETRY_MS[0] - 1)
  assert.equal(h.sources.length, 1)
  await h.time.advance(1)
  assert.equal(h.sources.length, 2)
  // The office is still away: each wait is longer, up to the last.
  h.office.status = 0
  const waits = []
  for (let i = 0; i < 6; i++) {
    const at = h.time.now()
    h.last.fail()
    await h.settle()
    const count = h.sources.length
    while (h.sources.length === count) await h.time.advance(100)
    waits.push(h.time.now() - at)
  }
  assert.deepEqual(waits, [2000, 5000, 10000, 10000, 10000, 10000])
  assert.equal(h.unpaired, 0, 'no answer, or any answer but 401, is not "unpaired"')
  assert.deepEqual(h.states, ['connected', 'reconnecting'], 'said once, not at every try')
  // Back: the first frame of the new connection is marked, and the waits start over.
  h.last.open()
  h.last.frame({ seq: 9 })
  assert.deepEqual(h.states, ['connected', 'reconnecting', 'connected'])
  assert.deepEqual(h.seen.at(-1), [{ seq: 9 }, true])
  h.last.fail()
  await h.settle()
  await h.time.advance(RETRY_MS[0])
  assert.equal(h.sources.at(-2).closed, true)
  assert.equal(h.last.closed, false)
  // Only one source is ever open, and a closed one is never listened to again.
  const old = h.sources[0]
  old.frame({ seq: 'stale' })
  old.open()
  old.fail()
  assert.ok(h.seen.every(([value]) => value.seq !== 'stale'))
  assert.equal(h.sources.filter(source => !source.closed).length, 1)
})

test('the stream: a 401 from the office means the pairing is gone, and it stops', async () => {
  const h = harness()
  h.stream.start()
  h.last.open()
  h.office.status = 401
  h.last.fail()
  await h.settle()
  assert.equal(h.unpaired, 1)
  await h.time.advance(60000)
  assert.equal(h.sources.length, 1, 'it does not keep knocking')
  assert.equal(h.stream.wake({ hiddenMs: 60000 }), false)
  assert.equal(h.sources.length, 1)
  for (const status of [0, 200, 403, 404, 500, 502]) {
    const other = harness()
    other.stream.start()
    other.office.status = status
    other.last.fail()
    await other.settle()
    await other.time.advance(RETRY_MS[0])
    assert.equal(other.unpaired, 0, String(status))
    assert.equal(other.sources.length, 2, String(status))
  }
  // An answer that comes after the page has moved on (it woke and reconnected) is not acted on.
  const late = harness()
  late.stream.start()
  late.office.hang = true
  late.last.fail()
  late.stream.wake()
  late.last.open()
  await late.settle()
  assert.equal(late.unpaired, 0)
  assert.equal(late.stream.state, 'connected')
})

test('waking up: the stream is reopened at once if it dropped or the page slept, and left alone otherwise', async () => {
  // Awake again a moment later with the stream open: nothing to do.
  const quick = harness()
  quick.stream.start()
  quick.last.open()
  assert.equal(quick.stream.wake({ hiddenMs: STALE_MS - 1 }), false)
  assert.equal(quick.stream.wake(), false)
  assert.equal(quick.sources.length, 1)
  assert.deepEqual(quick.states, ['connected'])

  // Hidden long enough to have been frozen: the old stream cannot be trusted even if it says
  // it is open. It is dropped unread and a new one opened, with an honest word meanwhile.
  const slept = harness()
  slept.stream.start()
  slept.last.open()
  slept.last.frame({ seq: 1 })
  const frozen = slept.last
  assert.equal(slept.stream.wake({ hiddenMs: STALE_MS }), true)
  assert.equal(frozen.closed, true)
  assert.equal(slept.sources.length, 2)
  assert.deepEqual(slept.states, ['connected', 'reconnecting'])
  // Frames the frozen page had queued behind the old stream arrive now. They are not read.
  frozen.frame({ seq: 2, effects: [{ id: 5 }] })
  assert.equal(slept.seen.length, 1)
  slept.last.open()
  slept.last.frame({ seq: 7 })
  assert.deepEqual(slept.seen.at(-1), [{ seq: 7 }, true])
  assert.deepEqual(slept.states, ['connected', 'reconnecting', 'connected'])
  // Back from the back-forward cache: always a new stream.
  assert.equal(slept.stream.wake({ persisted: true }), true)
  assert.equal(slept.sources.length, 3)

  // It dropped while the page slept and a retry is waiting out its timer: do not wait.
  const dropped = harness()
  dropped.stream.start()
  dropped.last.open()
  dropped.office.status = 0
  for (let i = 0; i < 3; i++) {
    dropped.last.fail()
    await dropped.settle()
    await dropped.time.advance(RETRY_MS[i])
  }
  dropped.last.fail()
  await dropped.settle()
  const before = dropped.sources.length
  assert.equal(dropped.stream.wake({ hiddenMs: 0 }), true)
  assert.equal(dropped.sources.length, before + 1, 'at once')
  await dropped.time.advance(60000)
  assert.equal(dropped.sources.length, before + 1, 'and the timer it replaced does not open another')
  // A try is already on its way: a second wake-up (pageshow after visibilitychange) adds nothing.
  assert.equal(dropped.stream.wake({ hiddenMs: 0 }), false)
  assert.equal(dropped.sources.length, before + 1)
  // After waking, the waits start from the shortest again.
  dropped.last.fail()
  await dropped.settle()
  await dropped.time.advance(RETRY_MS[0])
  assert.equal(dropped.sources.length, before + 2)
  dropped.stream.stop()
  assert.equal(dropped.last.closed, true)
  await dropped.time.advance(60000)
  assert.equal(dropped.sources.length, before + 2)
})

test('reconnecting replays nothing: sounds, confetti and handoffs from while the page slept are skipped, new ones play once', async () => {
  // The page's own `receive`, reduced to what decides which effects play.
  let cursor = null
  const played = []
  const h = harness({
    onSnapshot(value, first) {
      const step = anim.effectsCursor(cursor, value, undefined, first)
      cursor = step.cursor
      played.push(...step.play.map(effect => effect.id))
    }
  })
  const effect = (id, at, t = 'done') => ({ id, at, t, actor: 'writer', runId: 'r' + id, ok: true })
  const frame = (now, effects) => snapshot({ epoch: 1, now, effects })
  h.stream.start()
  h.last.open()
  h.last.frame(frame(1000, [effect(1, 900)]))
  assert.deepEqual(played, [], 'the first snapshot of a page load plays nothing, as before')
  h.last.frame(frame(2000, [effect(1, 900), effect(2, 1900, 'handoff')]))
  assert.deepEqual(played, [2], 'live effects play')

  // The phone sleeps for ten minutes. A run finished, an alert came and a handoff happened:
  // the last two within the ten seconds in which an effect still counts as fresh.
  const asleep = [effect(2, 1900, 'handoff'), effect(3, 300000), effect(4, 598000, 'alert'), effect(5, 599500, 'handoff')]
  const frozen = h.last
  h.stream.wake({ hiddenMs: 600000 })
  frozen.frame(frame(300000, asleep.slice(0, 2)))            // queued behind the frozen stream
  frozen.frame(frame(599500, asleep))
  h.last.open()
  h.last.frame(frame(600000, asleep))
  assert.deepEqual(played, [2], 'nothing from the time asleep is played')
  assert.deepEqual(cursor, { epoch: 1, lastEffectId: 5 })
  // The same without the wake-up call: the stream just dropped and the browser came back.
  h.last.frame(frame(601000, asleep.concat(effect(6, 600900))))
  assert.deepEqual(played, [2, 6], 'what happens next plays')
  h.office.status = 0
  h.last.fail()
  await h.settle()
  await h.time.advance(RETRY_MS[0])
  h.last.open()
  h.last.frame(frame(603000, asleep.concat(effect(6, 600900), effect(7, 602500), effect(8, 602900, 'alert'))))
  assert.deepEqual(played, [2, 6])
  h.last.frame(frame(603100, asleep.concat(effect(6, 600900), effect(7, 602500), effect(8, 602900, 'alert'))))
  assert.deepEqual(played, [2, 6], 'and a skipped effect does not turn up with the next frame')
  h.last.frame(frame(604000, [effect(8, 602900, 'alert'), effect(9, 603900)]))
  assert.deepEqual(played, [2, 6, 9])
  // A restarted office (a new epoch) is a fresh start either way.
  h.last.frame(snapshot({ epoch: 2, now: 605000, effects: [effect(1, 604900)] }))
  assert.deepEqual(played, [2, 6, 9])
  assert.deepEqual(cursor, { epoch: 2, lastEffectId: 1 })

  // The cursor by itself: `first` never plays, and never moves the cursor backwards.
  const at = { epoch: 1, lastEffectId: 4 }
  assert.deepEqual(anim.effectsCursor(at, frame(100, [effect(5, 99), effect(6, 100)]), undefined, true),
    { cursor: { epoch: 1, lastEffectId: 6 }, play: [] })
  assert.deepEqual(anim.effectsCursor(at, frame(100, [effect(2, 99)]), undefined, true), { cursor: at, play: [] })
  assert.deepEqual(anim.effectsCursor(at, frame(100, [effect(5, 99)]), undefined, false).play.map(e => e.id), [5])
  assert.deepEqual(anim.effectsCursor(at, frame(100, [effect(5, 99)])).play.map(e => e.id), [5])
})

test('the page wires the stream to the room: first snapshots play nothing, a lost pairing goes to /pair, waking reconnects', () => {
  const fs = require('node:fs')
  const game = fs.readFileSync(require.resolve('../public/game.js'), 'utf8')
  assert.match(game, /function receive\(value, first\) \{/)
  assert.match(game, /const step = effectsCursor\(cursor, snapshot, undefined, first\)/)
  assert.match(game, /open: \(\) => new EventSource\('\/events'\)/)
  assert.match(game, /probe: \(\) => fetch\('\/api\/state', \{ cache: 'no-store' \}\)\.then\(response => response\.status\)/)
  assert.match(game, /onUnpaired: \(\) => location\.replace\('\/pair'\)/)
  assert.match(game, /const words = \{ connected: 'Connected', reconnecting: 'Reconnecting' \}/)
  assert.match(game, /document\.addEventListener\('visibilitychange', \(\) => \{\s+if \(document\.hidden\) hiddenAt = Date\.now\(\)\s+else seen\(false\)/)
  assert.match(game, /addEventListener\('pageshow', event => \{ if \(!document\.hidden\) seen\(event\.persisted\) \}\)/)
  assert.match(game, /stream\.wake\(\{ hiddenMs, persisted \}\)/)
  assert.doesNotMatch(game, /Disconnected/)
  // The page talks to the office and to nobody else, and asks for no permission.
  for (const file of ['game.js', 'panel.js', 'companion.js', 'index.html']) {
    const source = fs.readFileSync(require.resolve('../public/' + file), 'utf8')
    assert.doesNotMatch(source, /https?:\/\//, file)
    assert.doesNotMatch(source, /Notification\.requestPermission|pushManager|serviceWorker|sendBeacon/, file)
    assert.doesNotMatch(source, /\.innerHTML|insertAdjacentHTML|document\.write/, file)
  }
  for (const match of game.matchAll(/fetch\(([^)]*)\)/g)) assert.match(match[1], /^'\/api\//)
})

// ---- Keep the screen on ----

function lockRoom({ saved, supported = true, refuse = false } = {}) {
  const requests = [], reports = []
  let visible = true
  const storage = { [AWAKE_KEY]: saved, getItem(k) { return this[k] }, setItem(k, v) { this[k] = v } }
  const room = { refuse }
  const wakeLock = supported ? {
    request(type) {
      if (room.refuse) return Promise.reject(new Error('NotAllowedError'))
      const lock = { type, released: false, listeners: [],
        addEventListener(name, fn) { if (name === 'release') this.listeners.push(fn) },
        async release() { this.drop() },
        // The browser lets go of it (the page was hidden), or we did.
        drop() { if (!this.released) { this.released = true; for (const fn of this.listeners) fn() } } }
      requests.push(lock)
      return Promise.resolve(lock)
    }
  } : undefined
  const awake = createWakeLock({ storage, wakeLock, visible: () => visible, changed: state => reports.push(state) })
  const settle = () => new Promise(resolve => setImmediate(resolve))
  return { awake, requests, reports, storage, room, settle, show(value) { visible = value; awake.sync() } }
}

test('keep screen on: off by default, remembered, and asked for only where there is a wake lock', async () => {
  const fresh = lockRoom()
  assert.equal(fresh.awake.supported, true)
  assert.equal(fresh.awake.enabled, false)
  fresh.awake.sync()
  await fresh.settle()
  assert.equal(fresh.requests.length, 0, 'nothing is asked for until it is switched on')
  fresh.awake.setEnabled(true)
  await fresh.settle()
  assert.equal(fresh.storage[AWAKE_KEY], 'on')
  assert.deepEqual(fresh.requests.map(lock => lock.type), ['screen'])
  assert.equal(fresh.awake.held, true)
  assert.deepEqual(fresh.reports.at(-1), { enabled: true, held: true, failed: false })
  // Remembered like the sound setting: the next page load takes the lock without being asked.
  assert.equal(AWAKE_KEY, 'crew-cottage.awake')
  const next = lockRoom({ saved: fresh.storage[AWAKE_KEY] })
  assert.equal(next.awake.enabled, true)
  next.awake.sync()
  await next.settle()
  assert.equal(next.requests.length, 1)
  // Off again: the lock is let go and the choice remembered.
  fresh.awake.setEnabled(false)
  await fresh.settle()
  assert.equal(fresh.requests[0].released, true)
  assert.equal(fresh.awake.held, false)
  assert.equal(fresh.storage[AWAKE_KEY], 'off')
  assert.equal(lockRoom({ saved: 'off' }).awake.enabled, false)
  assert.equal(lockRoom({ saved: 'yes' }).awake.enabled, false)

  // No wake lock in this browser: nothing is asked for, whatever was saved.
  const none = lockRoom({ saved: 'on', supported: false })
  assert.equal(none.awake.supported, false)
  none.awake.sync()
  none.awake.setEnabled(true)
  await none.settle()
  assert.equal(none.awake.held, false)
  // Storage that throws (private browsing) does not stop it working for this visit.
  const locked = createWakeLock({
    storage: { getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') } },
    wakeLock: { request: async () => ({ addEventListener() {}, async release() {} }) }, visible: () => true
  })
  assert.equal(locked.enabled, false)
  locked.setEnabled(true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(locked.held, true)
})

test('keep screen on: taken again whenever the page comes back, one request at a time, and honest when refused', async () => {
  const room = lockRoom({ saved: 'on' })
  room.awake.sync()
  room.awake.sync()
  room.awake.sync()
  await room.settle()
  assert.equal(room.requests.length, 1, 'one request, however often it is asked while that one is out')
  room.awake.sync()
  await room.settle()
  assert.equal(room.requests.length, 1, 'and none while the lock is held')

  // The page is hidden: the browser drops the lock. Seen again: a new one.
  room.requests[0].drop()
  assert.equal(room.awake.held, false)
  assert.deepEqual(room.reports.at(-1), { enabled: true, held: false, failed: false })
  room.show(false)
  await room.settle()
  assert.equal(room.requests.length, 1, 'not while hidden')
  room.show(true)
  await room.settle()
  assert.equal(room.requests.length, 2)
  assert.equal(room.awake.held, true)
  // Hidden while we still hold it (some browsers are late): let go, then take again.
  room.show(false)
  await room.settle()
  assert.equal(room.requests[1].released, true)
  room.show(true)
  await room.settle()
  assert.equal(room.requests.length, 3)

  // Switched off, or hidden, while a request is out: the lock that arrives is handed straight back.
  const racing = lockRoom()
  racing.awake.setEnabled(true)
  racing.awake.setEnabled(false)
  await racing.settle()
  assert.equal(racing.requests.length, 1)
  assert.equal(racing.requests[0].released, true)
  assert.equal(racing.awake.held, false)

  // Refused (low power mode): it says so, stays switched on, and asks again next time.
  const refused = lockRoom({ refuse: true })
  refused.awake.setEnabled(true)
  await refused.settle()
  assert.deepEqual(refused.reports.at(-1), { enabled: true, held: false, failed: true })
  assert.equal(refused.awake.enabled, true)
  refused.room.refuse = false
  refused.show(true)
  await refused.settle()
  assert.deepEqual(refused.reports.at(-1), { enabled: true, held: true, failed: false })
})

test('keep screen on: the button is hidden until a wake lock is found, and shows what is so', async () => {
  const listeners = {}
  const button = { hidden: true, textContent: 'Keep screen on', title: '', attributes: {},
    setAttribute(name, value) { this.attributes[name] = value },
    addEventListener(name, fn) { listeners[name] = fn } }
  const page = wakeLock => ({
    document: { hidden: false, querySelector: id => id === '#awake' ? button : null, addEventListener(name, fn) { listeners['document.' + name] = fn } },
    localStorage: { getItem() { return null }, setItem() {} },
    navigator: wakeLock === undefined ? {} : { wakeLock }
  })
  companion.attach(page(undefined))
  assert.equal(button.hidden, true, 'no wake lock: no button')
  assert.deepEqual(listeners, {})
  companion.attach({ document: { querySelector: () => null } })

  let refuse = false
  companion.attach(page({ request: async () => { if (refuse) throw new Error('no'); return { addEventListener() {}, async release() {} } } }))
  assert.equal(button.hidden, false)
  assert.equal(button.attributes['aria-pressed'], 'false')
  listeners.click()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(button.attributes['aria-pressed'], 'true')
  assert.equal(button.textContent, 'Keep screen on')
  assert.equal(typeof listeners['document.visibilitychange'], 'function')
  listeners.click()
  assert.equal(button.attributes['aria-pressed'], 'false')
  refuse = true
  listeners.click()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(button.attributes['aria-pressed'], 'true')
  assert.equal(button.textContent, 'Keep screen on (not now)')
  assert.match(button.title, /would not keep the screen on/)
})
