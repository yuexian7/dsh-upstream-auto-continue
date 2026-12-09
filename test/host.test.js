import test from 'node:test'
import assert from 'node:assert/strict'
import { apply } from '../index.js'

const sdk = {
  isAgentLoopRequest: () => false,
  createUserMessage: () => ({ id: 'm', role: 'user', content: [], source: { kind: 'user' } }),
}

function fakeCtx() {
  const routes = new Map()
  const agents = new Map()
  return {
    routes,
    agents,
    on() { return () => {} },
    effect(fn) { const off = fn(); return () => typeof off === 'function' && off() },
    agents2: undefined,
    webServer: {
      origin: 'http://127.0.0.1:58875',
      register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) },
    },
  }
}

function response() {
  return { status: 0, headers: {}, body: '', writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers) }, end(text) { this.body = text } }
}

test('the host plugin registers only its own read/action routes', async () => {
  const ctx = fakeCtx()
  ctx.agents = { get: () => undefined }
  const engine = await apply(ctx, { sdk, ephemeral: true, discover: async () => { throw new Error('offline-test') }, settings: { enabled: false } })
  assert.deepEqual([...ctx.routes.keys()].sort(), ['/upstream-auto-continue/action', '/upstream-auto-continue/status'])
  const res = response()
  await ctx.routes.get('/upstream-auto-continue/status')({ method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:58875' } }, res)
  assert.equal(res.status, 200)
  const value = JSON.parse(res.body)
  assert.equal(value.ok, true)
  assert.equal(value.enabled, false)
  assert.match(value.warning, /不会自动修改/)
  await engine.dispose()
})

test('the status route refuses a cross-site or non-loopback caller', async () => {
  const ctx = fakeCtx()
  const engine = await apply(ctx, { sdk, ephemeral: true, discover: async () => { throw new Error('offline-test') }, settings: { enabled: false } })
  const route = ctx.routes.get('/upstream-auto-continue/status')
  const foreign = response()
  await route({ method: 'GET', socket: { remoteAddress: '10.0.0.2' }, headers: { host: '127.0.0.1:58875' } }, foreign)
  assert.equal(foreign.status, 403)
  const crossSite = response()
  await route({ method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:58875', origin: 'http://evil.example' } }, crossSite)
  assert.equal(crossSite.status, 403)
  await engine.dispose()
})

test('a settings action requires the explicit header and a JSON content type', async () => {
  const ctx = fakeCtx()
  const engine = await apply(ctx, { sdk, ephemeral: true, discover: async () => { throw new Error('offline-test') }, settings: { enabled: false } })
  const route = ctx.routes.get('/upstream-auto-continue/action')
  const rejected = response()
  await route({ method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:58875', 'content-type': 'application/json' }, [Symbol.asyncIterator]: async function* () { yield Buffer.from('{}') } }, rejected)
  assert.equal(rejected.status, 403)
  const accepted = response()
  await route({ method: 'POST', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:58875', origin: 'http://127.0.0.1:58875', 'content-type': 'application/json', 'x-dsh-uac-action': '1' }, [Symbol.asyncIterator]: async function* () { yield Buffer.from(JSON.stringify({ action: 'settings', enabled: false, irWorkspace: 'D:/WorkSpace/magpie插件/IR' })) } }, accepted)
  assert.equal(accepted.status, 200)
  await engine.dispose()
})
