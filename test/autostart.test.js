const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { main } = require('../bin/autostart')

const label = 'com.crew-cottage.office'
const job = 'gui/501/' + label
const bootout = ['launchctl', 'bootout', job]

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const file = path.join(home, 'Library', 'LaunchAgents', label + '.plist')
  const log = path.join(home, '.crew-cottage', 'office.log')
  const calls = [], probes = []
  let loaded = false
  const options = {
    home, platform: 'darwin', uid: 501,
    env: { CREW_COTTAGE_RECORD: 'private-record', CREW_COTTAGE_PORT: '9999', TOKEN: 'private-token' },
    realpathSync(file) {
      if (file === process.execPath) return fs.realpathSync(file)
      throw new Error('Missing node candidate')
    },
    run(cmd, args) {
      calls.push([cmd, ...args])
      if (args[0] === 'bootstrap') loaded = true
      if (!loaded) return { status: 113, stderr: 'Could not find service' }
      if (args[0] === 'bootout') loaded = false
      return { status: 0 }
    },
    probe(port) { probes.push(port); return false }
  }
  async function cli(...args) {
    const lines = []
    const print = line => lines.push(line)
    const code = await main(args, { ...options, out: print, warn: print })
    return { code, output: lines.join('\n') }
  }
  return { home, file, log, calls, probes, options, cli }
}

// Parse the subset of XML plist types used by the agent, checking matching tags.
function parse(xml) {
  const tokens = xml.match(/<[^>]+>|[^<]+/g).filter(token => token.trim())
  const expect = token => assert.equal(tokens.shift(), token)
  function value() {
    const tag = tokens.shift()
    if (tag === '<true/>' || tag === '<false/>') return tag === '<true/>'
    if (tag === '<dict>') {
      const dict = {}
      while (tokens[0] !== '</dict>') {
        expect('<key>')
        const key = tokens.shift()
        expect('</key>')
        assert.ok(!Object.hasOwn(dict, key))
        dict[key] = value()
      }
      expect('</dict>')
      return dict
    }
    if (tag === '<array>') {
      const items = []
      while (tokens[0] !== '</array>') items.push(value())
      expect('</array>')
      return items
    }
    assert.ok(tag === '<string>' || tag === '<integer>')
    const raw = tokens.shift()
    expect('</' + tag.slice(1))
    assert.doesNotMatch(raw, /&(?!amp;|lt;|gt;|quot;|apos;)/)
    return tag === '<integer>' ? Number(raw) : raw.replaceAll('&lt;', '<').replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&')
  }
  assert.match(tokens.shift(), /^<\?xml /)
  assert.match(tokens.shift(), /^<!DOCTYPE plist /)
  expect('<plist version="1.0">')
  const result = value()
  expect('</plist>')
  assert.equal(tokens.length, 0)
  return result
}

test('install writes the complete agent with private logging and no inherited environment', async t => {
  const { file, log, calls, probes, cli } = fixture(t)
  const root = path.resolve(__dirname, '..')
  const result = await cli('install')
  assert.equal(result.code, 0)
  assert.ok(result.output.includes(log))
  assert.match(result.output, /npm run unautostart/)
  assert.deepEqual(parse(fs.readFileSync(file, 'utf8')), {
    Label: label, ProgramArguments: [process.execPath, path.join(root, 'server.js')],
    WorkingDirectory: root, RunAtLoad: true, KeepAlive: { SuccessfulExit: false },
    ThrottleInterval: 10, StandardOutPath: log, StandardErrorPath: log, ProcessType: 'Background'
  })
  if (process.platform !== 'win32') {
    const mode = name => fs.statSync(name).mode & 0o777
    assert.equal(mode(file), 0o644)
    assert.equal(mode(path.dirname(log)), 0o700)
    assert.equal(mode(log), 0o600)
  }
  assert.deepEqual(calls, [bootout, ['launchctl', 'bootstrap', 'gui/501', file]])
  assert.deepEqual(probes, [4517])
})

const kegNode = '/opt/homebrew/Cellar/node@22/22.22.0/bin/node'
const optNode = '/opt/homebrew/opt/node@22/bin/node'

function mockNode(options, links, nonExecutable = []) {
  options.execPath = kegNode
  options.realpathSync = file => {
    if (file === kegNode) return file
    if (Object.hasOwn(links, file)) return links[file]
    throw new Error('Missing node candidate')
  }
  options.accessSync = (file, mode) => {
    assert.equal(mode, fs.constants.X_OK)
    if (nonExecutable.includes(file)) throw new Error('Permission denied')
  }
}

test('install selects the matching Homebrew opt symlink', async t => {
  const { options, file, cli } = fixture(t)
  mockNode(options, { [optNode]: kegNode })
  const result = await cli('install')
  assert.equal(result.code, 0)
  assert.equal(parse(fs.readFileSync(file, 'utf8')).ProgramArguments[0], optNode)
  assert.doesNotMatch(result.output, /Upgrading Node/)
})

test('install prefers the first stable executable PATH alias for this Node binary', async t => {
  const { options, file, cli } = fixture(t)
  options.env.PATH = [
    '/different/bin', '/no-execute/bin', '/tmp/bin', '/home/user/.npm/_npx/hash/bin',
    path.dirname(kegNode), '/home/user/.nvm/versions/node/v22.22.0/bin', '/matching/bin', '/later/bin'
  ].join(path.delimiter)
  mockNode(options, {
    '/different/bin/node': '/different/actual/node',
    '/no-execute/bin/node': kegNode,
    '/tmp/bin/node': kegNode,
    '/home/user/.npm/_npx/hash/bin/node': kegNode,
    '/home/user/.nvm/versions/node/v22.22.0/bin/node': kegNode,
    '/matching/bin/node': kegNode,
    '/later/bin/node': kegNode,
    '/opt/homebrew/bin/node': kegNode,
    [optNode]: kegNode
  }, ['/no-execute/bin/node'])
  assert.equal((await cli('install')).code, 0)
  assert.equal(parse(fs.readFileSync(file, 'utf8')).ProgramArguments[0], '/matching/bin/node')
})

test('install falls back to the versioned execPath and prints an upgrade note', async t => {
  const { options, file, cli } = fixture(t)
  mockNode(options, {})
  const result = await cli('install')
  assert.equal(result.code, 0)
  assert.equal(parse(fs.readFileSync(file, 'utf8')).ProgramArguments[0], kegNode)
  assert.match(result.output, /^Note: Upgrading Node may require running npm run autostart again\.$/m)
})

test('status reports a missing node path from the plist', async t => {
  const { home, options, cli } = fixture(t)
  options.execPath = path.join(home, 'Node & tools', 'bin', 'node')
  assert.equal((await cli('install')).code, 0)
  const result = await cli('status')
  assert.equal(result.code, 0)
  assert.ok(result.output.split('\n').includes('Node path is missing: ' + options.execPath))
})

test('escaped paths round-trip and only the explicit port enters the environment', async t => {
  const { home, options, file, cli, probes, calls } = fixture(t)
  options.root = path.join(home, 'A & <B> office')
  options.env.CREW_COTTAGE_HOME = path.join(home, 'logs & more')
  assert.equal((await cli('install', '--port', '5000')).code, 0)
  const xml = fs.readFileSync(file, 'utf8')
  assert.match(xml, /A &amp; &lt;B&gt; office/)
  const agent = parse(xml)
  assert.equal(agent.ProgramArguments[1], path.join(options.root, 'server.js'))
  assert.equal(agent.WorkingDirectory, options.root)
  assert.equal(agent.StandardOutPath, path.join(options.env.CREW_COTTAGE_HOME, 'office.log'))
  assert.ok(fs.existsSync(agent.StandardOutPath))
  assert.deepEqual(agent.EnvironmentVariables, { CREW_COTTAGE_PORT: '5000' })
  assert.deepEqual(probes, [5000])
  assert.match((await cli('status')).output, /present.*\nLoaded: yes\nPort: 5000/)
  assert.deepEqual(calls.at(-1), ['launchctl', 'print', job])
})

test('reinstall reloads without rewriting until configuration changes', async t => {
  const { file, calls, cli } = fixture(t)
  await cli('install')
  fs.utimesSync(file, 100, 100)
  const second = await cli('install')
  assert.equal(second.code, 0)
  assert.match(second.output, /No changes needed/)
  assert.equal(fs.statSync(file).mtimeMs, 100000)
  assert.deepEqual(calls.slice(2), calls.slice(0, 2))
  assert.equal((await cli('install', '--port=65535')).code, 0)
  assert.equal(parse(fs.readFileSync(file, 'utf8')).EnvironmentVariables.CREW_COTTAGE_PORT, '65535')
})

test('invalid ports and unsupported platforms have no side effects', async t => {
  const { home, options, calls, probes, cli } = fixture(t)
  for (const port of ['0', '-1', '65536', '1.5', 'abc', '']) {
    assert.equal((await cli('install', '--port=' + port)).code, 1)
  }
  options.platform = 'linux'
  const result = await cli('install')
  assert.equal(result.code, 1)
  assert.match(result.output, /^.*macOS only.*service manager.*node server.js.*$/)
  assert.deepEqual(fs.readdirSync(home), [])
  assert.deepEqual(calls, [])
  assert.deepEqual(probes, [])
})

test('dry runs preview commands without writes, subprocesses or connections', async t => {
  const { home, file, cli, calls, probes } = fixture(t)
  const result = await cli('install', '--dry-run')
  assert.equal(result.code, 0)
  assert.match(result.output, /<plist /)
  assert.ok(result.output.includes(bootout.join(' ')))
  assert.match(result.output, /launchctl bootstrap gui\/501/)
  assert.ok(result.output.includes(file))
  assert.deepEqual(fs.readdirSync(home), [])
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'original')
  assert.ok((await cli('uninstall', '--dry-run')).output.includes(bootout.join(' ')))
  assert.equal(fs.readFileSync(file, 'utf8'), 'original')
  assert.deepEqual(calls, [])
  assert.deepEqual(probes, [])
})

test('uninstall removes only the agent and handles an absent job', async t => {
  const { file, log, calls, cli } = fixture(t)
  await cli('install')
  fs.writeFileSync(log, 'keep')
  assert.equal((await cli('uninstall')).code, 0)
  assert.equal(fs.existsSync(file), false)
  const second = await cli('uninstall')
  assert.equal(second.code, 0)
  assert.match(second.output, /Nothing to remove/)
  assert.deepEqual(calls.slice(-2), [bootout, bootout])
  assert.equal(fs.readFileSync(log, 'utf8'), 'keep')
  assert.match((await cli('status')).output, /absent.*\nLoaded: no\nPort: 4517/)
})

test('bootstrap failure reports stderr and leaves the plist', async t => {
  const { options, cli, file } = fixture(t)
  options.run = (_, [action]) => ({ status: 1, stderr: action + ' denied' })
  const result = await cli('install')
  assert.equal(result.code, 1)
  assert.match(result.output, /bootstrap denied/)
  assert.ok(fs.existsSync(file))
})

test('a busy port warns but still loads', async t => {
  const { options, cli, calls } = fixture(t)
  options.probe = async () => true
  const result = await cli('install')
  assert.equal(result.code, 0)
  assert.match(result.output, /another copy.*4517.*launchd will keep retrying/)
  assert.equal(calls.at(-1)[1], 'bootstrap')
})

test('generic bootout errors require confirmation that the job is absent', async t => {
  const { options, file, cli } = fixture(t)
  await cli('install')
  let loaded = true
  options.run = (_, [action]) => action === 'bootout'
    ? { status: 5, stderr: 'Input/output error' }
    : { status: loaded ? 0 : 113 }
  assert.equal((await cli('uninstall')).code, 1)
  assert.ok(fs.existsSync(file))
  loaded = false
  assert.equal((await cli('uninstall')).code, 0)
  assert.equal(fs.existsSync(file), false)
})
