import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

test('shipped client registers usable native config and tab modules without browser installation',async()=>{
  let definition
  runInNewContext(await readFile('client.js','utf8'),{window:{__ModuleLoader__:{load:value=>{definition=value}}}})
  assert.equal(definition.id,'dsh-upstream-auto-continue')
  const calls=[]
  const react={createElement:(component,props)=>({component,props}),useState(){},useEffect(){}}
  const plugin=definition.factory(name=>{assert.equal(name,'react');return react})
  assert.deepEqual(Array.from(plugin.inject),['slots'])
  const ctx={slots:{inject:(slot,fn)=>fn(),register:(spec,component)=>{calls.push({spec,component});return ()=>{}}}}
  plugin.apply(ctx)
  const config=calls.find(x=>x.spec.name==='plugins.bundle.config')
  assert.equal(config.spec.key,'dsh-upstream-auto-continue')
  assert.equal(config.component({view:'summary'}),null)
  assert.equal(typeof config.component({view:'detail'}).component,'function')
  const tab=calls.find(x=>x.spec.name==='plugins.tab')
  assert.equal(tab.spec.label(),'上游异常自动继续')
  assert.equal(typeof tab.component,'function')
})
