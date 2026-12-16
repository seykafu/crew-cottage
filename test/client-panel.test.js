const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

test('panel refetches only the selected history on revision changes without done', () => {
  const node = () => ({childNodes:[], append(){}, replaceChildren(){}, setAttribute(){},
    removeAttribute(){}, addEventListener(){}, querySelector(){}})
  const context = {document:{querySelector:node,createElement:node},CrewCompanion:require('../public/companion.js')}
  const source = fs.readFileSync(require.resolve('../public/panel.js'),'utf8')
  vm.runInNewContext(source.replace('export function','function'),context)
  const requests = []
  const panel = context.createPanel({people:['kasey','writer','visitor'].map(id=>({id,label:id})),
    drawIcon(){}, loadHistory(key) { requests.push(key); return [] }})
  const update = (rev,visitorRev) => panel.update({actors:[{key:'writer',rev}],visitorRev},[])
  update(1,0)
  panel.select('writer')
  update(1,1)
  update(2,1)
  panel.select('visitor')
  update(3,1)
  update(3,2)
  assert.deepEqual(requests,['writer','writer','visitor','visitor'])
})

// ---- The strip above the room and the list under it, on a small stand-in for the DOM ----

class El {
  constructor(tag) {
    this.tag = tag
    this.children = []
    this.attributes = {}
    this.listeners = {}
    this.own = ''
    this.className = ''
  }
  get childNodes() { return this.children }
  append(...nodes) { this.children.push(...nodes) }
  replaceChildren(...nodes) { this.children = nodes }
  set textContent(value) { this.children = []; this.own = String(value) }
  get textContent() { return this.own + this.children.map(child => child.textContent).join('') }
  setAttribute(name, value) { this.attributes[name] = String(value) }
  getAttribute(name) { return this.attributes[name] ?? null }
  removeAttribute(name) { delete this.attributes[name] }
  addEventListener(name, fn) { (this.listeners[name] ??= []).push(fn) }
  click() { for (const fn of this.listeners.click ?? []) fn({}) }
  querySelector() { return null }
  all(test, found = []) {
    for (const child of this.children) {
      if (test(child)) found.push(child)
      child.all(test, found)
    }
    return found
  }
}

function page({ clock, narrow = true } = {}) {
  const ids = {}
  const document = {
    title: 'Crew Cottage', activeElement: null,
    querySelector: id => ids[id] ??= new El(id),
    createElement: tag => new El(tag)
  }
  const companion = require('../public/companion.js')
  const context = { document, CrewCompanion: companion, Intl, Date }
  const source = fs.readFileSync(require.resolve('../public/panel.js'), 'utf8')
  vm.runInNewContext(source.replace('export function', 'function'), context)
  const calls = { reveal: 0, history: [] }
  const people = ['kasey', 'builder', 'writer', 'visitor'].map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) }))
  const panel = context.createPanel({
    people, drawIcon() {}, loadHistory(key) { calls.history.push(key); return [] },
    clock, narrow: () => narrow, reveal: () => calls.reveal++,
    waiting: () => ['writer']
  })
  const rows = box => ids[box].children.map(item => ({
    item, button: item.children[0], state: item.attributes['data-state'],
    title: item.children[0]?.children[0]?.children[0]?.textContent, words: item.children[0]?.children[0]?.children[1]?.textContent,
    wait: item.all(node => node.className === 'wait')[0]
  }))
  return { panel, document, ids, calls, rows }
}

const T = Date.parse('2026-12-15T15:00:00Z')
const markup = '<img src=x onerror=alert(1)> & </li><script>alert(2)</script>'
function busy(alerts) {
  const alert = (ms, message) => ({ kind: 'permission_prompt', message, at: T - ms })
  const run = (id, fields) => Object.assign({ id, sid: 's', project: 'crew-cottage · laptop', label: 'Builder', title: 't',
    state: 'working', startedAt: T - 900000, lastEventAt: T - 30000, tool: null, toolCount: 0, alert: null, note: '' }, fields)
  const all = [
    ['builder', run('r1', { alert: alert(125000, markup), tool: { name: 'Bash', short: 'Bash', detail: 'npm test', at: T - 200000 } })],
    ['builder', run('r2', { project: 'garden', alert: alert(60000, 'Second') })],
    ['writer', run('r3', { label: 'Writer', alert: alert(30000, 'Third') })],
    ['writer', run('r4', { label: 'Writer', alert: alert(20000, 'Fourth') })],
    ['stranger', run('r5', { label: '<b>Stranger</b>', alert: alert(10000, 'Fifth') })]
  ].slice(0, alerts)
  const runsOf = key => all.filter(([actor]) => actor === key).map(([, run]) => run)
  return {
    version: 1, epoch: 1, seq: 1, now: T, eventCount: 3,
    kasey: { status: 'working', sessions: [{ sid: 's', project: 'crew-cottage · laptop', title: '', status: 'busy', tool: null, openRuns: alerts, alert: null, lastAt: T }] },
    actors: ['builder', 'writer', 'stranger'].map(key => ({ key, rev: 1, label: key, status: 'working', count: runsOf(key).length,
      alert: runsOf(key)[0]?.alert ?? null, bubble: null, runs: key === 'writer' && !runsOf(key).length
        ? [run('r9', { label: 'Writer', lastEventAt: T - 45000 })] : runsOf(key), today: 0, latest: null })),
    visitors: [], visitorRev: 0, board: { total: 0, rows: [] }, log: [], effects: []
  }
}

test('the strip shows who is waiting as plain text, three at most, counts them in the title, and goes when they do', () => {
  let now = T
  const { panel, document, ids, rows } = page({ clock: () => now })
  const strip = () => rows('#needs')
  assert.equal(ids['#needs'].children.length, 0)
  assert.equal(document.title, 'Crew Cottage')

  panel.update(busy(5), [])
  assert.equal(document.title, '(5) Crew Cottage')
  assert.deepEqual(strip().map(row => [row.state, row.title, row.words]), [
    ['alert', 'Builder · crew-cottage · laptop', markup],
    ['alert', 'Builder · garden', 'Second'],
    ['alert', 'Writer · crew-cottage · laptop', 'Third'],
    ['more', undefined, undefined]
  ])
  assert.equal(strip()[3].button.textContent, '+2 more')
  // The notification's own characters, as text: no element was made from them.
  const words = strip()[0].button.children[0].children[1]
  assert.equal(words.tag, 'small')
  assert.equal(words.children.length, 0)
  assert.equal(words.own, markup)
  // How long, counted by the hub's clock; kept out of what a screen reader is told as it ticks,
  // which hears the hour instead.
  assert.deepEqual(strip().slice(0, 3).map(row => row.wait.textContent), ['2 min', '1 min', '30 s'])
  for (const row of strip().slice(0, 3)) {
    assert.equal(row.wait.attributes['aria-hidden'], 'true')
    assert.match(row.button.textContent, /waiting since \d\d:\d\d$/)
    assert.equal(row.button.type, 'button')
  }

  // Live: a second later only the words of the wait change. The buttons are the same buttons,
  // so a finger already on one is not left pressing nothing.
  const before = strip().map(row => row.button)
  now = T + 31000
  panel.tick()
  assert.deepEqual(strip().slice(0, 3).map(row => row.wait.textContent), ['2 min', '1 min', '1 min'])
  panel.update(Object.assign(busy(5), { seq: 2, now }), [])
  assert.deepEqual(strip().map(row => row.button), before)

  // "+2 more" opens the rest, "Show fewer" closes it.
  strip()[3].button.click()
  assert.deepEqual(strip().map(row => row.words ?? row.button.textContent), [markup, 'Second', 'Third', 'Fourth', 'Fifth', 'Show fewer'])
  assert.equal(strip()[4].title, '<b>Stranger</b> · crew-cottage · laptop')
  strip()[5].button.click()
  assert.equal(strip().length, 4)
  strip()[3].button.click()
  assert.equal(strip().length, 6)
  // With three or fewer left there is nothing to fold, and the next stack starts folded.
  panel.update(busy(2), [])
  assert.deepEqual(strip().map(row => row.words), [markup, 'Second'])
  assert.equal(document.title, '(2) Crew Cottage')
  panel.update(busy(5), [])
  assert.equal(strip().length, 4)

  // No alert, no strip: the list is empty (and so has no height) and the title is plain again.
  panel.update(busy(0), [])
  assert.equal(ids['#needs'].children.length, 0)
  assert.equal(document.title, 'Crew Cottage')
})

test('pressing a row of the strip or the list opens that entry and brings it into view', () => {
  const { panel, calls, rows, ids } = page({ clock: () => T })
  panel.update(busy(5), [])
  assert.equal(panel.selected, 'kasey')
  rows('#needs')[2].button.click()
  assert.equal(panel.selected, 'writer')
  assert.equal(calls.reveal, 1)
  assert.equal(calls.history.at(-1), 'writer')
  rows('#needs')[0].button.click()
  assert.equal(panel.selected, 'builder')
  assert.equal(calls.reveal, 2)
  // A key that is not on the roster opens nothing. It is never used as a class, an id or a URL.
  rows('#needs')[3].button.click()
  rows('#needs')[4].button.click()
  assert.equal(panel.selected, 'builder')
  assert.equal(calls.reveal, 2)
  assert.deepEqual(calls.history.filter(key => key === 'stranger'), [])

  // The list under the room: the same rows in the same words, whoever needs the owner first.
  const list = rows('#glance')
  assert.deepEqual(list.map(row => [row.state, row.title, row.words, row.wait.textContent]), [
    ['alert', 'Builder · crew-cottage · laptop', 'needs you', '2 min'],
    ['alert', 'Builder · garden', 'needs you', '1 min'],
    ['alert', 'Writer · crew-cottage · laptop', 'needs you', '30 s'],
    ['alert', 'Writer · crew-cottage · laptop', 'needs you', '20 s'],
    ['alert', '<b>Stranger</b> · crew-cottage · laptop', 'needs you', '10 s'],
    ['working', 'Session · crew-cottage · laptop', 'waiting on 5 runs', '']
  ])
  list[5].button.click()
  assert.equal(panel.selected, 'kasey')
  assert.equal(calls.reveal, 3)
  // Only the fixed names ever become an attribute.
  for (const row of list.concat(rows('#needs'))) assert.match(row.state, /^(alert|working|handed|lost|more)$/)

  // Quiet: what the one working run is doing, and everybody else in a line that opens the crew.
  panel.update(busy(0), [])
  assert.deepEqual(rows('#glance').map(row => [row.state, row.title, row.words, row.wait.textContent]), [
    ['working', 'Session · crew-cottage · laptop', 'thinking', '0 s'],
    ['working', 'Writer · crew-cottage · laptop', 'waiting', '45 s']
  ])
  const everyone = ids['#everyone'], roster = ids['#roster']
  assert.equal(everyone.textContent, '2 at the table')
  assert.equal(roster.attributes['data-open'], undefined)
  everyone.click()
  assert.equal(everyone.attributes['aria-expanded'], 'true')
  assert.equal(roster.attributes['data-open'], '')
  everyone.click()
  assert.equal(everyone.attributes['aria-expanded'], 'false')
  assert.equal(roster.attributes['data-open'], undefined)
  // The crew's own buttons bring the details into view on a phone, where they are far below.
  roster.children[2].children[0].click()
  assert.equal(panel.selected, 'writer')
  assert.equal(calls.reveal, 4)
  const wide = page({ clock: () => T, narrow: false })
  wide.ids['#roster'].children[1].children[0].click()
  assert.equal(wide.panel.selected, 'builder')
  assert.equal(wide.calls.reveal, 0, 'beside the room they are already in view')
  // Nothing at all going on.
  wide.panel.update({}, [])
  assert.equal(wide.ids['#glance'].textContent, 'Nothing in progress.')
  assert.equal(wide.ids['#everyone'].textContent, 'The crew')
})

test('the page: the strip is a polite live region above the room, and the narrow rules keep to 44 px', () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8')
  const css = fs.readFileSync(require.resolve('../public/style.css'), 'utf8')
  assert.match(html, /<\/header>\s*<ul id="needs" aria-live="polite" aria-label="Waiting on you"><\/ul>\s*<main>/)
  assert.doesNotMatch(html, /aria-live="assertive"|role="alert"/)
  assert.match(html, /<ul id="glance"[^>]*><\/ul>\s*<button type="button" id="everyone" aria-expanded="false" aria-controls="roster">/)
  assert.match(html, /<button type="button" id="awake" aria-pressed="false" hidden>Keep screen on<\/button>/)
  assert.ok(html.indexOf('/companion.js') < html.indexOf('/game.js'))
  // The strip does not flash or move: no animation or transition anywhere in the sheet.
  assert.doesNotMatch(css, /animation|@keyframes|transition:(?! none)/)
  assert.match(css, /#needs button \{ min-height: 44px/)
  const narrow = css.slice(css.indexOf('@media (max-width: 959px)'), css.indexOf('@media (prefers-reduced-motion'))
  assert.match(narrow, /\n {2}button \{ min-height: 44px \}/)
  assert.match(narrow, /#glance \{ display: block/)
  assert.match(narrow, /#roster \{ display: none/)
  assert.match(narrow, /#roster\[data-open\] \{ display: block \}/)
  assert.match(narrow, /env\(safe-area-inset-left\)/)
  // Beside the room (the desktop layout) the list and its line are not shown at all.
  const wide = css.slice(0, css.indexOf('@media (max-width: 959px)'))
  assert.match(wide, /#glance, #everyone \{ display: none \}/)
  assert.doesNotMatch(wide, /#roster \{ display: none/)
  assert.match(wide, /env\(safe-area-inset-top\)/)
})
