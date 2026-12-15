// The side panel. Every string from a snapshot or a history entry is set with textContent;
// class names, attributes and URLs are never built from them.

const statuses = { idle: 'idle', handed: 'handed over', working: 'working', lost: 'lost track', alert: 'needs you' }
const states = { handed: 'handed over', working: 'working', lost: 'lost track', done: 'done', failed: 'failed' }
const clock = new Intl.DateTimeFormat('en-CA', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Toronto'
})

const list = value => Array.isArray(value) ? value : []
const record = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {}
const text = value => typeof value === 'string' ? value : ''
const whole = value => Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
const time = ms => Number.isFinite(ms) ? clock.format(new Date(ms)) : ''
const pick = (table, key) => typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : ''
const joined = parts => parts.filter(Boolean).join(' · ')

function el(tag, content, className) {
  const node = document.createElement(tag)
  if (content != null) node.textContent = content
  if (className) node.className = className
  return node
}

function toolLine(tool) {
  const t = record(tool)
  return [text(t.short) || text(t.name), text(t.detail)].filter(Boolean).join(' ')
}

export function createPanel({ people, loadHistory, drawIcon, onSelect }) {
  const roster = document.querySelector('#roster')
  const boardButton = document.querySelector('#board-button')
  const name = document.querySelector('#name')
  const about = document.querySelector('#prop')
  const runsBox = document.querySelector('#runs')
  const historyBox = document.querySelector('#history')
  const logBox = document.querySelector('#log')
  const count = document.querySelector('#count')
  const buttons = new Map()     // person id -> { button, status, today }
  let snapshot = {}
  let selected = 'kasey'
  let view = 'actor'            // 'actor' | 'board'
  let request = 0               // newest history request; older answers are dropped
  let drawn = { runs: '', log: '' }

  for (const person of people) {
    const item = el('li')
    const button = el('button')
    button.type = 'button'
    const icon = document.createElement('canvas')
    icon.width = 16
    icon.height = 24
    icon.setAttribute('aria-hidden', 'true')
    drawIcon(person.id, icon)
    const who = el('span', null, 'who')
    const status = el('small', 'idle')
    who.append(el('span', person.label), status)
    const today = el('span', '', 'today')
    button.append(icon, who, today)
    button.addEventListener('click', () => select(person.id))
    item.append(button)
    roster.append(item)
    buttons.set(person.id, { button, status, today })
  }

  // Arrow keys move through the crew; Enter and Space press the focused button as usual.
  roster.addEventListener('keydown', event => {
    const all = Array.from(buttons.values(), entry => entry.button)
    const at = all.indexOf(document.activeElement)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key]
    if (at < 0 || to === undefined) return
    event.preventDefault()
    const next = all[Math.max(0, Math.min(all.length - 1, to))]
    for (const button of all) button.tabIndex = button === next ? 0 : -1
    next.focus()
  })
  boardButton.addEventListener('click', () => showBoard())

  const actorOf = key => list(snapshot.actors).find(a => record(a).key === key)
  const rowOf = key => list(record(snapshot.board).rows).find(row => record(row).actor === key)

  function mark() {
    for (const [id, { button }] of buttons) {
      const on = view === 'actor' && id === selected
      button.setAttribute('aria-pressed', String(on))
      if (on) button.setAttribute('aria-current', 'true')
      else button.removeAttribute('aria-current')
      button.tabIndex = id === selected ? 0 : -1
    }
    boardButton.setAttribute('aria-pressed', String(view === 'board'))
  }

  function summary(id) {
    if (id === 'kasey') {
      const kasey = record(snapshot.kasey)
      const open = list(kasey.sessions).length
      return [joined([pick(statuses, kasey.status) || 'idle', open ? open + (open === 1 ? ' session' : ' sessions') : '']), 0]
    }
    if (id === 'visitor') {
      const here = list(snapshot.visitors).length
      return [here ? here + ' here' : 'nobody in', whole(record(rowOf(id)).count)]
    }
    const actor = record(actorOf(id))
    const open = whole(actor.count)
    const status = actor.alert ? statuses.alert : pick(statuses, actor.status) || 'idle'
    return [joined([status, open >= 2 ? 'x' + open : '']), whole(actor.today)]
  }

  function runItem(run, extra) {
    const item = el('li')
    item.append(el('strong', text(run.title) || 'Untitled'))
    item.append(el('span', joined([extra, text(run.project), pick(states, run.state), toolLine(run.tool)]), 'meta'))
    const alert = text(record(run.alert).message)
    if (alert) item.append(el('span', alert, 'alert'))
    const note = text(run.note)
    if (note) item.append(el('span', note, 'meta'))
    return item
  }

  function sessionItem(session) {
    const item = el('li')
    item.append(el('strong', text(session.project) || 'unknown'))
    const open = whole(session.openRuns)
    item.append(el('span', joined([
      text(session.title), session.status === 'busy' ? 'busy' : 'idle', toolLine(session.tool),
      open ? open + ' open' : ''
    ]), 'meta'))
    const alert = text(record(session.alert).message)
    if (alert) item.append(el('span', alert, 'alert'))
    return item
  }

  function showRuns() {
    let heading = 'Open runs', items = [], empty = 'Nothing open.'
    if (view === 'board') {
      const board = record(snapshot.board)
      heading = 'Finished today: ' + whole(board.total)
      empty = 'Nothing finished yet today.'
      for (const row of list(board.rows).map(record)) {
        const tasks = list(row.tasks).map(record)
        if (!tasks.length) continue
        items.push(el('li', joined([text(row.label), String(whole(row.count))]), 'group'))
        for (const task of tasks) {
          const item = el('li')
          item.append(el('strong', text(task.title) || 'Untitled'))
          item.append(el('span', joined([
            time(task.at), text(task.label), text(task.project), task.ok === false ? 'failed' : ''
          ]), 'meta'))
          items.push(item)
        }
      }
    } else if (selected === 'kasey') {
      heading = 'Sessions'
      empty = 'No active sessions.'
      items = list(record(snapshot.kasey).sessions).map(record).map(sessionItem)
    } else if (selected === 'visitor') {
      heading = 'At the hot desk'
      empty = 'Nobody is visiting.'
      items = list(snapshot.visitors).map(record).map(v => runItem(v, text(v.label)))
    } else {
      items = list(record(actorOf(selected)).runs).map(record).map(run => runItem(run, ''))
    }
    // Rebuild only when the words change, so a selection or scroll position survives snapshots.
    const fresh = el('div')
    fresh.append(el('h3', heading))
    if (items.length) {
      const ul = el('ul')
      ul.append(...items)
      fresh.append(ul)
    } else fresh.append(el('p', empty, 'empty'))
    const key = view + '|' + selected + '|' + fresh.textContent
    if (key === drawn.runs) return
    drawn.runs = key
    runsBox.replaceChildren(...fresh.childNodes)
  }

  function entryMeta(entry) {
    return joined([
      time(entry.finishedAt), text(entry.label), text(entry.project),
      entry.ok === false ? 'failed' + (text(entry.reason) ? ' (' + text(entry.reason) + ')' : '') : ''
    ])
  }

  function showHistory(state, entries) {
    historyBox.replaceChildren()
    if (view === 'board' || selected === 'kasey') return
    historyBox.append(el('h3', 'Latest result'))
    if (state !== 'ready') {
      historyBox.append(el('p', state === 'loading' ? 'Loading…' : 'History is not available.', 'empty'))
      return
    }
    const [latest, ...older] = list(entries).map(record)
    if (!latest) {
      historyBox.append(el('p', 'No finished tasks yet.', 'empty'))
      return
    }
    historyBox.append(el('strong', text(latest.title) || 'Untitled'), el('span', entryMeta(latest), 'meta'))
    const output = el('pre', text(latest.output) || text(latest.excerpt) || 'No report', 'output')
    output.tabIndex = 0
    output.setAttribute('role', 'region')
    output.setAttribute('aria-label', 'Latest output')
    historyBox.append(output)
    const files = list(record(latest.meta).touchedFiles).filter(file => typeof file === 'string')
    if (files.length) historyBox.append(el('span', 'Files: ' + files.join(', '), 'meta'))
    if (latest.truncated === true) historyBox.append(el('span', 'Output was cut at the stored limit.', 'meta'))
    if (!older.length) return
    historyBox.append(el('h3', 'Earlier'))
    for (const entry of older.slice(0, 30)) {
      const details = el('details')
      details.append(el('summary', joined([time(entry.finishedAt), text(entry.title) || 'Untitled',
                                            entry.ok === false ? 'failed' : ''])))
      details.append(el('span', entryMeta(entry), 'meta'))
      details.append(el('pre', text(entry.excerpt) || 'No report', 'excerpt'))
      historyBox.append(details)
    }
  }

  async function refresh() {
    const mine = ++request
    if (view === 'board' || selected === 'kasey') return showHistory('ready', [])
    const key = selected
    if (!historyBox.querySelector('.output')) showHistory('loading')
    try {
      const entries = await loadHistory(key)
      if (mine === request) showHistory('ready', entries)
    } catch (error) {
      console.warn('History:', error)
      if (mine === request) showHistory('error')
    }
  }

  function showLog() {
    const lines = list(snapshot.log).slice(0, 20).map(record)
    const key = lines.map(line => text(line.id) + text(line.text)).join('|')
    if (key === drawn.log) return
    drawn.log = key
    logBox.replaceChildren(...lines.map(line => {
      const item = el('li')
      item.append(el('time', time(line.at)), el('span', text(line.text)))
      return item
    }))
    if (!lines.length) logBox.append(el('li', 'Quiet so far.', 'empty'))
  }

  function show() {
    for (const [id, { status, today }] of buttons) {
      const [words, done] = summary(id)
      status.textContent = words
      today.textContent = done ? String(done) : ''
      today.title = done ? done + ' finished today' : ''
    }
    if (view === 'board') {
      name.textContent = 'Today'
      about.textContent = 'What the crew finished today, by desk.'
    } else {
      const person = people.find(p => p.id === selected)
      const live = selected === 'codex' ? text(record(actorOf('codex')).label) : ''
      name.textContent = live && live !== person.label ? person.label + ' · ' + live : person.label
      about.textContent = joined([person.model ?? (selected === 'kasey' ? 'Lead' : 'Temps'), person.prop])
    }
    showRuns()
    showLog()
    count.textContent = String(whole(snapshot.eventCount))
  }

  function select(id) {
    if (!buttons.has(id)) return
    selected = id
    view = 'actor'
    mark()
    show()
    showHistory('loading')
    refresh()
    onSelect?.()
  }

  function showBoard() {
    view = 'board'
    mark()
    show()
    refresh()
    onSelect?.()
  }

  const revision = () => selected === 'visitor' ? snapshot.visitorRev : actorOf(selected)?.rev

  // effects: the effects that start with this snapshot (already filtered by the cursor).
  function update(next, effects) {
    const previous = revision(), epoch = snapshot.epoch
    snapshot = record(next)
    show()
    const finished = list(effects).some(e => record(e).t === 'done' && record(e).actor === selected)
    if (view === 'actor' && (finished || previous !== revision() || epoch !== snapshot.epoch)) refresh()
  }

  select('kasey')
  return {
    update, select, showBoard,
    get selected() { return view === 'actor' ? selected : null }
  }
}
