import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'

test('shipped client registers only the native bundle config page',async()=>{
  let definition
  runInNewContext(await readFile('client.js','utf8'),{window:{__ModuleLoader__:{load:value=>{definition=value}}}})
  assert.equal(definition.id,'dsh-upstream-auto-continue')
  const calls=[]
  const react={createElement:(component,props)=>({component,props}),useState(){},useEffect(){}}
  const plugin=definition.factory(name=>{assert.equal(name,'react');return react})
  assert.deepEqual(Array.from(plugin.inject),['slots'])
  const ctx={slots:{inject:(slot,fn)=>fn(),register:(spec,component)=>{calls.push({spec,component});return ()=>{}}}}
  plugin.apply(ctx)
  // The native Plugins page is the only entry point: no contributed tab.
  assert.equal(calls.length,1)
  assert.equal(calls.some(x=>x.spec.name==='plugins.tab'),false)
  const config=calls[0]
  assert.equal(config.spec.name,'plugins.bundle.config')
  assert.equal(config.spec.key,'dsh-upstream-auto-continue')
  assert.equal(config.component({view:'summary'}),null)
  assert.equal(typeof config.component({view:'page'}).component,'function')
})
