const test = require('node:test')
const assert = require('node:assert/strict')
const { tokenize, parseCodexCommand } = require('../lib/normalize')
const parse = cmd => parseCodexCommand(cmd, '/work', '/home/user')
test('words, quotes, escapes, operators and redirects', () => {
  assert.deepEqual(tokenize("cd x && a 'b c' d\\ e | b; c\nd||e & f 2>&1"), [['cd','x'],['a','b c','d e'],['b'],['c'],['d'],['e'],['f']])
  assert.deepEqual(tokenize('"a\\"b\\\\c"'), [['a"b\\c']])
  for (const prefix of ['cd x && bash ', 'x | env NAME=val ', 'FOO=1 sh ', '']) {
    const job = parse(prefix + '"$CREW/scripts/codex.sh" "a b.md" --tier sol --model astra-fast --read-only --resume >> out')
    assert.equal(job.resultPath,'/work/a b.result.json')
    assert.equal(job.tier,'astra')
    assert.ok(job.resume && job.readOnly)
  }
})
test('paths, scripts, models and size limit', () => {
  assert.equal(parse('~/.claude/scripts/codex.sh ~/job.md --cwd /else --tier sol').resultPath,'/home/user/job.result.json')
  assert.equal(parse('/bin/codex.sh /tmp/job --effort high').resultPath,'/tmp/job.result.json')
  assert.equal(parse('codex.sh $SCRATCH/x.md').resultPath,null)
  assert.equal(parseCodexCommand('codex.sh x.md').resultPath,null)
  assert.equal(parse('task.sh spec.md --cwd wt --model SOL-pro').label,'Sol')
  assert.equal(parse('codex.sh a.md; codex.sh b.md').promptName,'a')
  for (const cmd of ['codex.sh --tier sol','mycodex.sh a.md','task.sh a.md','task.sh a --cwd wt',
    'echo codex.sh x.md',' '.repeat(8192)+'codex.sh a.md']) assert.equal(parse(cmd),null)
})
