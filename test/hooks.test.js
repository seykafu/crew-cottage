const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')
const { EVENTS, hookUrl, isOurs, install, uninstall } = require('../lib/hooks-config')

const original = `{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"/bin/sh -c 'true'","timeout":5}]}]},
 "enabledPlugins":{"crew@claude-build":true},"model":"opus[1m]","theme":"dark","tui":"fullscreen"}`

test('install adds exactly one unfiltered group per supported event and replaces ports', () => {
  assert.deepEqual(EVENTS, [
    'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'SubagentStart', 'SubagentStop',
    'Stop', 'Notification', 'SessionEnd', 'UserPromptSubmit'
  ])
  const input = JSON.parse(original)
  const first = install(input, 4517)
  assert.notEqual(first, input)
  assert.deepEqual(input, JSON.parse(original))
  assert.deepEqual(Object.keys(first.hooks), ['SessionStart', ...EVENTS])
  assert.deepEqual(install(first, 4517), first)
  const second = install(first, 7777)
  for (const event of EVENTS) {
    assert.equal(first.hooks[event][0].hooks[0].url, 'http://127.0.0.1:4517/hook')
    assert.deepEqual(second.hooks[event], [{ hooks: [{
      type: 'http', url: 'http://127.0.0.1:7777/hook', timeout: 2, headers: { 'X-Crew-Cottage': '1' }
    }] }])
  }
  assert.deepEqual(uninstall(install({}, 4517)), {})
  assert.equal(JSON.stringify(uninstall(second)), JSON.stringify(input))
})

test('ownership requires the exact URL, HTTP type and marker, even in mixed groups', () => {
  const ours = { type: 'http', url: hookUrl(4517), headers: { 'X-Crew-Cottage': '1' } }
  const foreign = [
    { type: 'http', url: ours.url },
    { ...ours, type: 'command' },
    { ...ours, url: ours.url + '/other' },
    { ...ours, url: 'http://localhost:4517/hook' },
    { ...ours, headers: { 'X-Crew-Cottage': 1 } }
  ]
  assert.ok(isOurs(ours))
  assert.ok(foreign.every(handler => !isOurs(handler)))
  const input = {
    theme: 'dark',
    hooks: {
      Stop: [{ hooks: [ours] }],
      Custom: [{ hooks: [ours, ours] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [ours, ...foreign, ours] }],
      SessionStart: JSON.parse(original).hooks.SessionStart
    },
    extraKnownMarketplaces: { sample: { source: 'git' } }
  }
  const before = JSON.stringify(input)
  const clean = uninstall(input)
  assert.notEqual(clean, input)
  assert.deepEqual(clean.hooks, {
    PreToolUse: [{ matcher: 'Bash', hooks: foreign }],
    SessionStart: input.hooks.SessionStart
  })
  assert.deepEqual(uninstall(clean), clean)
  const installed = install(input, 4517)
  assert.deepEqual(Object.keys(installed.hooks).slice(0, 3), ['Stop', 'PreToolUse', 'SessionStart'])
  assert.equal(JSON.stringify(uninstall(installed)), JSON.stringify(clean))
  assert.equal(JSON.stringify(input), before)
})

test('odd settings survive both operations', () => {
  for (const hooks of [null, false, 'strange', 42, []]) {
    assert.deepEqual(install({ hooks }, 4517), { hooks })
    assert.deepEqual(uninstall({ hooks }), { hooks })
  }
  const input = { hooks: {
    Stop: null, Notification: {}, Custom: [],
    PreToolUse: [null, {}, { hooks: 'bad' }, { hooks: [null, false] }]
  } }
  const before = JSON.stringify(input)
  const installed = install(input, 4517)
  assert.equal(installed.hooks.Stop, null)
  assert.equal(installed.hooks.PreToolUse.length, 5)
  assert.equal(JSON.stringify(uninstall(installed)), before)
  assert.equal(JSON.stringify(input), before)
})

function fixture(t, content = original) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-hooks-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const dir = path.join(home, '.claude')
  const file = path.join(dir, 'settings.json')
  if (content !== null) {
    fs.mkdirSync(dir)
    fs.writeFileSync(file, content)
    fs.chmodSync(file, 0o640)
  }
  function run(...args) {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../bin/hooks.js'), ...args], {
      env: { ...process.env, HOME: home, CREW_COTTAGE_PORT: '' }, encoding: 'utf8'
    })
    if (result.error) throw result.error
    return result
  }
  const read = () => fs.readFileSync(file, 'utf8')
  const backups = () => fs.readdirSync(dir).filter(name => name !== 'settings.json')
  return { dir, file, run, read, backups }
}

test('CLI backs up exact bytes, preserves mode, skips repeat writes and restores settings', t => {
  const { dir, file, run, read, backups } = fixture(t)
  const first = run('install')
  assert.equal(first.status, 0, first.stderr)
  assert.match(first.stdout, /SessionEnd/)
  assert.match(first.stdout, /\/hooks/)
  assert.equal(backups().length, 1)
  const [backup] = backups()
  assert.match(backup, /^settings\.json\.crew-cottage-backup-\d{8}-\d{6}$/)
  assert.ok(first.stdout.includes(path.join(dir, backup)))
  assert.equal(fs.readFileSync(path.join(dir, backup), 'utf8'), original)
  const installed = read()
  assert.equal(installed, JSON.stringify(install(JSON.parse(original), 4517), null, 2) + '\n')
  assert.equal(fs.statSync(file).mode & 0o777, 0o640)
  const inode = fs.statSync(file).ino
  const repeat = run('install')
  assert.equal(repeat.status, 0, repeat.stderr)
  assert.match(repeat.stdout, /no changes/i)
  assert.equal(read(), installed)
  assert.equal(fs.statSync(file).ino, inode)
  assert.deepEqual(backups(), [backup])
  const removal = run('uninstall')
  assert.equal(removal.status, 0, removal.stderr)
  assert.match(removal.stdout, /Removed: PreToolUse/)
  assert.deepEqual(JSON.parse(read()), JSON.parse(original))
  assert.equal(backups().length, 2)
  assert.equal(fs.readFileSync(path.join(dir, backup), 'utf8'), original)
})

test('CLI can start from a missing directory and dry-run without creating it', t => {
  const { dir, run, read, backups } = fixture(t, null)
  const dry = run('install', '--port', '8123', '--dry-run')
  assert.equal(dry.status, 0, dry.stderr)
  assert.deepEqual(JSON.parse(dry.stdout), install({}, 8123))
  assert.equal(fs.existsSync(dir), false)
  const result = run('install', '--port', '8123')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(read(), dry.stdout)
  assert.deepEqual(backups(), [])
})

test('invalid JSON is never overwritten or backed up', t => {
  const { run, read, backups } = fixture(t, '{')
  const result = run('install')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /invalid JSON/i)
  assert.equal(read(), '{')
  assert.deepEqual(backups(), [])
})

test('dry-run respects URL patterns and leaves settings untouched', t => {
  for (const allowed of [[], ['http://127.0.0.1:45*/hook'], [hookUrl(4517)]]) {
    const settings = { ...JSON.parse(original), allowedHttpHookUrls: allowed }
    const content = JSON.stringify(settings)
    const { run, read, backups } = fixture(t, content)
    const result = run('install', '--dry-run')
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr.includes('allowedHttpHookUrls'), !allowed.length)
    assert.deepEqual(JSON.parse(result.stdout), install(settings, 4517))
    assert.equal(read(), content)
    assert.deepEqual(backups(), [])
  }
})

test('uninstall does not reformat unrelated settings', t => {
  const { run, read, backups } = fixture(t)
  assert.equal(run('uninstall').status, 0)
  assert.equal(read(), original)
  assert.deepEqual(backups(), [])
})

test('uninstall with no settings leaves the directory absent', t => {
  const {dir,run} = fixture(t,null)
  assert.equal(run('uninstall').status,0)
  assert.equal(fs.existsSync(dir),false)
})

test('both CLIs work without util.parseArgs', t => {
  const {dir} = fixture(t,null)
  const home = path.dirname(dir)
  const input = path.join(home,'raw')
  fs.writeFileSync(input,'')
  const preload = path.join(home,'preload.js')
  fs.writeFileSync(preload,"require('node:util').parseArgs=undefined")
  for (const [script,...args] of [['hooks','install','--dry-run','--port=4567'],
    ['record-fixtures','--in',input,'--out',home,'--max=1']]) {
    const result = spawnSync(process.execPath,['-r',preload,
      path.join(__dirname,'../bin/'+script+'.js'),...args],{env:{...process.env,HOME:home},encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
  }
})
