import test from 'node:test'
import assert from 'node:assert/strict'
import { compilePattern, compilePatterns, matchesAny, MAX_PATTERNS, MAX_PATTERN_CHARS } from '../lib/match.js'

test('IR keywords are literal text, not a regex dialect', () => {
  const compiled = compilePattern('服务不可用')
  assert.equal(compiled.ok, true)
  assert.equal(compiled.test('上游返回：服务不可用，请稍后重试'), true)
  assert.equal(compiled.test('一切正常'), false)
  // Regex-looking input stays literal: IR keywords are not a pattern dialect.
  const slashed = compilePattern('/a.*b/')
  assert.equal(slashed.ok, true)
  assert.equal(slashed.test('prefix /a.*b/ suffix'), true)
  assert.equal(slashed.test('axxb'), false)
})

test('matching is case-insensitive for ASCII keywords', () => {
  assert.equal(compilePattern('Rate Limit').test('rate limit exceeded'), true)
})

test('invalid entries are dropped without throwing', () => {
  assert.equal(compilePattern('').ok, false)
  assert.equal(compilePattern(42).ok, false)
  assert.equal(compilePattern('x'.repeat(MAX_PATTERN_CHARS + 1)).code, 'too-long')
  const { patterns, dropped } = compilePatterns(['ok', '', null, 'x'.repeat(MAX_PATTERN_CHARS + 1)])
  assert.equal(patterns.length, 1)
  assert.deepEqual(dropped, ['empty', 'not-a-string', 'too-long'])
})

test('a configured list is bounded', () => {
  const { patterns } = compilePatterns(Array.from({ length: MAX_PATTERNS + 10 }, (_, index) => 'k' + index))
  assert.equal(patterns.length, MAX_PATTERNS)
})

test('the first matching pattern wins and empty haystacks never match', () => {
  const { patterns } = compilePatterns(['alpha', 'beta'])
  assert.deepEqual(matchesAny(patterns, ['xx beta yy']), { matched: true, index: 1, source: 'beta' })
  assert.deepEqual(matchesAny(patterns, []), { matched: false, index: -1 })
  assert.deepEqual(matchesAny([], ['alpha']), { matched: false, index: -1 })
  assert.deepEqual(matchesAny(patterns, [undefined, null, 7]), { matched: false, index: -1 })
})
