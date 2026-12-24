import assert from 'node:assert/strict'
import test from 'node:test'
import { formatDate, formatGradeLabel, formatPct, formatYen, pickName, splitClauses } from '../app/utils/format.ts'

test('dates carry the year only when it is not the server year', () => {
  assert.equal(formatDate('2026-12-23', '2026-12-25'), '12/23')
  assert.equal(formatDate('2025-12-23', '2026-12-25'), '2025/12/23')
  assert.equal(formatDate('2026-12-23', null), '2026/12/23')
})

test('prices, grades and changes', () => {
  assert.equal(formatYen(198000), '¥198,000')
  assert.equal(formatGradeLabel('ARS-10plus'), 'ARS 10+')
  assert.equal(formatGradeLabel('PSA-8.5'), 'PSA 8.5')
  assert.equal(formatPct(10.5), '+10.5%')
  assert.equal(formatPct(-8.7), '−8.7%')
  assert.equal(formatPct(0), '0%')
})

test('a missing name falls back and reports its language', () => {
  assert.deepEqual(pickName({ 'zh-TW': null, ja: 'テスト', en: 'Test' }, 'zh-TW'), { text: 'テスト', lang: 'ja' })
  assert.deepEqual(pickName({ 'zh-TW': '測試', ja: null, en: null }, 'en'), { text: '測試', lang: 'zh-Hant' })
})

test('clauses split after punctuation', () => {
  assert.deepEqual(splitClauses('這張卡，最近賣多少？'), ['這張卡，', '最近賣多少？'])
  assert.deepEqual(splitClauses('¥1 ≈ NT$0.2, updated.'), ['¥1 ≈ NT$0.2, ', 'updated.'])
})
