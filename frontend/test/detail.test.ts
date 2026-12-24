import assert from 'node:assert/strict'
import test from 'node:test'
import { compareOptions, ladderRows, parseDetailQuery, pickDefaultGrade, selectGrade } from '../app/utils/detail.ts'
import type { GradeEntry } from '../app/utils/detail.ts'

const entry = (grade: string, count: number, soldOn = '2026-12-01') => ({
  stats: { grade, count, latest: count ? { saleId: '1', priceJpy: 100, soldOn } : null },
  lastSale: { saleId: '1', priceJpy: 100, soldOn },
}) as unknown as GradeEntry

test('unreadable query values fall back to the defaults', () => {
  assert.deepEqual(parseDetailQuery({}), { grade: null, compare: null, period: 180 })
  assert.deepEqual(parseDetailQuery({ grade: 'PSA-8.5', compare: 'ARS-10plus', period: 'all' }), { grade: 'PSA-8.5', compare: 'ARS-10plus', period: 'all' })
  assert.deepEqual(parseDetailQuery({ grade: 'BGS-10', compare: ['ARS-9'], period: '31' }), { grade: null, compare: null, period: 180 })
})

test('the default grade: count, then newest, then higher grade, then PSA', () => {
  assert.equal(pickDefaultGrade([entry('PSA-10', 2), entry('ARS-9', 3)]), 'ARS-9')
  assert.equal(pickDefaultGrade([entry('PSA-10', 2, '2026-11-01'), entry('PSA-9', 2, '2026-12-01')]), 'PSA-9')
  assert.equal(pickDefaultGrade([entry('PSA-9', 2), entry('ARS-10', 2)]), 'ARS-10')
  assert.equal(pickDefaultGrade([entry('ARS-10', 2), entry('PSA-10', 2)]), 'PSA-10')
  assert.equal(pickDefaultGrade([entry('ARS-10', 2), entry('ARS-10plus', 2)]), 'ARS-10plus')
  // Nothing in the period: the newest sale of all time decides.
  assert.equal(pickDefaultGrade([entry('PSA-10', 0, '2025-01-01'), entry('ARS-8', 0, '2025-06-01')]), 'ARS-8')
  assert.equal(pickDefaultGrade([]), null)
  assert.equal(selectGrade([entry('PSA-10', 2)], 'ARS-7'), 'PSA-10')
})

test('the ladder lines the companies up and tells the empty cells apart', () => {
  const rows = ladderRows([entry('ARS-10plus', 1), entry('PSA-10', 0), entry('PSA-8.5', 2)])
  assert.deepEqual(rows.map((r) => r.grade), ['10+', '10', '8.5'])
  assert.deepEqual(rows.map((r) => r.cells.map((c) => c.state)), [['invalid', 'traded'], ['idle', 'never'], ['traded', 'invalid']])
})

test('only the other company with sales in the period can be compared', () => {
  const entries = [entry('PSA-10', 2), entry('PSA-9', 1), entry('ARS-10', 0), entry('ARS-9', 1)]
  assert.deepEqual(compareOptions(entries, 'PSA-10'), ['ARS-9'])
  assert.deepEqual(compareOptions(entries, 'ARS-9'), ['PSA-10', 'PSA-9'])
})
