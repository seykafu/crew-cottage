const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')

test('panel refetches only the selected history on revision changes without done', () => {
  const node = () => ({childNodes:[], append(){}, replaceChildren(){}, setAttribute(){},
    removeAttribute(){}, addEventListener(){}, querySelector(){}})
  const context = {document:{querySelector:node,createElement:node}}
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
