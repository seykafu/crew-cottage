const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {isBuiltin} = require('node:module')
const {normalize} = require('../lib/normalize')
const {initialState,reduce} = require('../lib/reducer')

function* files(dir) {
  for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const file = path.join(dir,entry.name)
    if (entry.isDirectory()) yield* files(file)
    else if (entry.isFile()) yield file
  }
}
const root = path.join(__dirname,'..')
test('public files avoid unsafe DOM and executable code sinks', () => {
  for (const file of files(path.join(root,'public'))) {
    assert.doesNotMatch(fs.readFileSync(file,'utf8'),/innerHTML|outerHTML|insertAdjacentHTML|document\s*\.\s*write|\beval\s*\(|\bnew\s+Function/,file)
  }
})

test('runtime imports are built-in or relative and package has no dependencies', () => {
  const pkg = require('../package.json')
  for (const key of ['dependencies','devDependencies','optionalDependencies']) assert.ok(!Object.hasOwn(pkg,key))
  const sources = ['lib','bin','public'].flatMap(dir=>[...files(path.join(root,dir))])
  for (const file of [...sources,path.join(root,'server.js')]) {
    if (!/\.(?:[mc]?js|html)$/.test(file)) continue
    const src = fs.readFileSync(file,'utf8')
    const imports = /\b(?:(?:require|import)\s*\(|import\b(?!\s*\.)(?:[^'";]*?\bfrom\s*)?)/g
    for (const match of src.matchAll(imports)) {
      const rest = src.slice(match.index + match[0].length)
      const literal = /^\s*(['"`])([^'"`]+)\1/.exec(rest)
      assert.ok(literal, file + ' uses a nonliteral module specifier')
      if (match[0].endsWith('(')) assert.match(rest.slice(literal[0].length), /^\s*\)/, file)
      const spec = literal[2]
      if (isBuiltin(spec)) continue
      assert.match(spec,/^\.{1,2}\//,file+' imports '+spec)
      require.resolve(path.resolve(path.dirname(file),spec))
    }
  }
})

test('prototype-shaped keys at multiple payload depths leave Object.prototype unchanged', () => {
  const before = Object.getOwnPropertyDescriptors(Object.prototype)
  const keys = JSON.parse('{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"prototype":{"polluted":3}}')
  const payload = {...keys,session_id:'s',hook_event_name:'PostToolUse',tool_name:'Agent',
    tool_input:{...keys,subagent_type:'crew:writer'},tool_response:{...keys,status:'completed',content:[{...keys,text:'ok'}]}}
  const state = reduce(initialState(0),normalize(payload),1)
  assert.deepEqual(Object.getOwnPropertyDescriptors(Object.prototype),before)
  assert.equal(state.history.writer[0].output,'ok')
})
