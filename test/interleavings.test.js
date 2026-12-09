import test from 'node:test'
import assert from 'node:assert/strict'
import { harness, beginTurn, dispatch, failTurn, receiptEnvelope, ackEnvelope } from './helpers/harness.js'

const deferred = () => Promise.withResolvers()
async function finish(h) { await Promise.allSettled([...h.engine.pending]) }

test('a user insertion during receipt wait invalidates the exact handshake', async () => {
  const entered = deferred(), release = deferred()
  const h = harness({ receipt: async id => { entered.resolve(); await release.promise; return receiptEnvelope(id, 's-1', {}) }, defer: r => ackEnvelope(r.requestId, r.sessionId, r) })
  await h.engine.connect()
  const a = beginTurn(h)
  await dispatch(h)
  const ending = failTurn(h, { a })
  await entered.promise
  h.emit('agent/inbox/inserted', { agent:a, message:{ id:'human-new' } })
  release.resolve()
  await ending; await finish(h)
  assert.equal(h.sent.length, 0)
  assert.equal(h.client.calls.includes('defer'), false)
  assert.equal(h.engine.sessions.get(a.id).state.lastDecision.code, 'changed')
})

test('disposal during defer wait cannot dispatch a followup after a valid ACK arrives', async () => {
  const entered = deferred(), release = deferred()
  const h = harness({ receipt:id => receiptEnvelope(id,'s-1',{}), defer:async r => { entered.resolve(); await release.promise; return ackEnvelope(r.requestId,r.sessionId,r) } })
  await h.engine.connect()
  const a = beginTurn(h); await dispatch(h)
  const ending = failTurn(h,{a})
  await entered.promise
  h.emit('agent/disposed',{agent:a})
  release.resolve()
  await ending; await finish(h)
  assert.equal(h.sent.length,0)
  assert.equal(h.engine.sessions.has(a.id),false)
})

test('an abandoned attempt cannot use a valid receipt or ACK',async()=>{
  const h=harness({receipt:id=>receiptEnvelope(id,'s-1',{}),defer:r=>ackEnvelope(r.requestId,r.sessionId,r)})
  await h.engine.connect()
  const a=beginTurn(h); await dispatch(h)
  await failTurn(h,{a,settle:'abandoned'}); await finish(h)
  assert.equal(h.sent.length,0)
  assert.equal(h.client.calls.includes('receipt'),false)
  assert.equal(h.engine.sessions.get(a.id).state.lastDecision.code,'attempt-uncommitted')
})

test('model alias changes during the ACK wait cannot wake the old route',async()=>{
  const entered=deferred(),release=deferred()
  const h=harness({receipt:id=>receiptEnvelope(id,'s-1',{}),defer:async r=>{entered.resolve(); await release.promise; return ackEnvelope(r.requestId,r.sessionId,r)}})
  await h.engine.connect()
  const a=beginTurn(h); await dispatch(h)
  const ending=failTurn(h,{a})
  await entered.promise
  a.model.current=()=>({provider:'magpie',model:'other'})
  release.resolve(); await ending; await finish(h)
  assert.equal(h.sent.length,0)
  assert.equal(h.engine.sessions.get(a.id).state.lastDecision.code,'model-changed')
})

test('lazy stream header scopes remain session-local under reversed await order',async()=>{
  const h=harness(); await h.engine.connect()
  beginTurn(h,{sessionId:'s-1',attemptId:'a-1'})
  beginTurn(h,{sessionId:'s-2',attemptId:'a-2'})
  const release1=deferred(),release2=deferred(),entered1=deferred(),entered2=deferred()
  const headers=new Map()
  const create=(id,release,entered)=>h.handlers.get('llm/stream')[0](h.sdk.mark({provider:'magpie',model:'auto',sessionId:id,messages:[],tools:[]}),()=>({[Symbol.asyncIterator]:()=>({next:async()=>{
    entered.resolve(); await release.promise
    const value=new Headers()
    h.handlers.get('llm-pi-ai/request-headers')[0]({provider:'magpie',model:'auto',sessionId:id,baseURL:'http://127.0.0.1:34679/v1'},value,()=>value)
    headers.set(id,value); return {done:true}
  }})}))
  const consume=async stream=>{for await(const x of stream)void x}
  const one=consume(create('s-1',release1,entered1)),two=consume(create('s-2',release2,entered2))
  await Promise.all([entered1.promise,entered2.promise])
  release2.resolve(); await two; release1.resolve(); await one
  assert.equal(headers.get('s-1').get('x-ir-bridge-session-id'),'s-1')
  assert.equal(headers.get('s-2').get('x-ir-bridge-session-id'),'s-2')
  assert.notEqual(headers.get('s-1').get('x-ir-bridge-request-id'),headers.get('s-2').get('x-ir-bridge-request-id'))
})
