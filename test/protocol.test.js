import test from 'node:test'
import assert from 'node:assert/strict'
import { HEADERS, bridgeHeaders, readBridgeHeaders, normalizeBaseUrl, newRequestId, REQUEST_ID_RE, isBridgeToken } from '../lib/protocol.js'

test('request identity is 128 random bits and never repeats', () => {
  const seen = new Set()
  for (let index = 0; index < 200; index += 1) { const id = newRequestId(); assert.match(id, REQUEST_ID_RE); assert.equal(seen.has(id), false); seen.add(id) }
})

test('bridge headers carry exactly the agreed private fields', () => {
  const headers = bridgeHeaders({ requestId: 'a'.repeat(32), sessionId: 'sess-1', token: 'b'.repeat(64) })
  assert.deepEqual(headers, {
    'x-ir-bridge-request-id': 'a'.repeat(32),
    'x-ir-bridge-session-id': 'sess-1',
    'x-ir-bridge-token': 'b'.repeat(64),
  })
})

test('incomplete identity adds no header at all', () => {
  assert.deepEqual(bridgeHeaders({ requestId: 'nope', sessionId: 's', token: 'b'.repeat(64) }), {})
  assert.deepEqual(bridgeHeaders({ requestId: 'a'.repeat(32), sessionId: 'has space', token: 'b'.repeat(64) }), {})
  assert.deepEqual(bridgeHeaders({ requestId: 'a'.repeat(32), sessionId: 's', token: 'short' }), {})
  assert.deepEqual(bridgeHeaders(), {})
})

test('IR side validates the same wire shape and rejects anything else', () => {
  assert.equal(readBridgeHeaders({ 'x-ir-bridge-request-id': 'a'.repeat(32), 'x-ir-bridge-session-id': 's-1', 'x-ir-bridge-token': 'b'.repeat(64) }).ok, true)
  assert.equal(readBridgeHeaders({ 'x-ir-bridge-request-id': 'A'.repeat(32), 'x-ir-bridge-session-id': 's-1', 'x-ir-bridge-token': 'b'.repeat(64) }).code, 'bad-request-id')
  assert.equal(readBridgeHeaders({ 'x-ir-bridge-request-id': 'a'.repeat(32), 'x-ir-bridge-session-id': 's/1', 'x-ir-bridge-token': 'b'.repeat(64) }).code, 'bad-session-id')
  assert.equal(readBridgeHeaders({ 'x-ir-bridge-request-id': 'a'.repeat(32), 'x-ir-bridge-session-id': 's-1' }).code, 'missing-token')
})

test('only the exact bridge base URL may receive a private header', () => {
  const bridge = normalizeBaseUrl('http://127.0.0.1:34679/v1/')
  assert.equal(bridge, 'http://127.0.0.1:34679/v1')
  assert.equal(normalizeBaseUrl('HTTP://127.0.0.1:34679/v1'), bridge)
  for (const other of ['http://127.0.0.1:34679/v2', 'http://127.0.0.1:34680/v1', 'https://127.0.0.1:34679/v1', 'http://127.0.0.1:34679/v1?x=1', 'http://user:pw@127.0.0.1:34679/v1']) {
    assert.notEqual(normalizeBaseUrl(other), bridge, other)
  }
})

test('token format is the 32-byte hex capability', () => {
  assert.equal(isBridgeToken('c'.repeat(64)), true)
  assert.equal(isBridgeToken('c'.repeat(63)), false)
  assert.equal(isBridgeToken('C'.repeat(64)), false)
  assert.equal(isBridgeToken(undefined), false)
})

test('the resume header has its own reserved name', () => {
  assert.equal(HEADERS.resumeId, 'x-ir-bridge-resume-id')
})
