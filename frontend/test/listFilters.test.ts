import assert from 'node:assert/strict'
import test from 'node:test'
import { GRADE_BUTTONS, parseListQuery, serializeListQuery } from '../../backend/src/core/list-query.ts'
import { gradeButtonState, listChips, pageBeyondEnd, pagerItems, parsePriceInput, searchOf, splitByRanges, toggleGradeButton } from '../app/utils/listFilters.ts'

const psaLow = GRADE_BUTTONS.find((b) => b.company === 'PSA' && b.andBelow)!

test('only the first ? of a path starts the query', () => {
  assert.equal(searchOf('/cards?q=a?b&page=2'), 'q=a?b&page=2')
  assert.equal(searchOf('/cards'), '')
})

test('an "and below" button selects all its grades and is one tag', () => {
  const grades = toggleGradeButton([], psaLow)
  assert.equal(grades.length, psaLow.grades.length)
  assert.equal(gradeButtonState(grades, psaLow), true)
  assert.equal(gradeButtonState(grades.slice(1), psaLow), 'mixed')
  assert.equal(toggleGradeButton(grades, psaLow).length, 0)
  const chips = listChips({ ...parseListQuery('').query, grades })
  assert.deepEqual(chips.map((c) => [c.kind, c.kind === 'grade' && c.value]), [['grade', 'PSA-7.5']])
  assert.equal(chips[0]!.without.grades.length, 0)
})

test('every tag can be removed on its own, keyword first, back on page 1', () => {
  const { query } = parseListQuery('q=a&series=5,6&grade=PSA-10,PSA-7&min=1000&max=2000&sort=count&page=3')
  const chips = listChips(query)
  assert.deepEqual(chips.map((c) => c.key), ['q', 'series-5', 'series-6', 'grade-PSA-10', 'grade-PSA-7', 'price'])
  assert.equal(serializeListQuery(chips[1]!.without), 'q=a&series=6&grade=PSA-10,PSA-7&min=1000&max=2000&sort=count')
  assert.equal(serializeListQuery(chips[5]!.without), 'q=a&series=5,6&grade=PSA-10,PSA-7&sort=count')
})

test('price boxes', () => {
  assert.equal(parsePriceInput(' ¥４０,000 '), 40000)
  assert.equal(parsePriceInput(''), null)
  assert.equal(parsePriceInput('0'), null)
  assert.equal(parsePriceInput('1.5'), undefined)
  assert.equal(parsePriceInput('-3'), undefined)
  assert.equal(parsePriceInput('9999999999'), undefined)
})

test('pager and pages past the end', () => {
  assert.deepEqual(pagerItems(2, 4), [1, 2, 3, 4])
  assert.deepEqual(pagerItems(1, 20), [1, 2, 3, 4, null, 20])
  assert.deepEqual(pagerItems(10, 20), [1, null, 9, 10, 11, null, 20])
  assert.deepEqual(pagerItems(20, 20), [1, null, 17, 18, 19, 20])
  assert.equal(pageBeyondEnd({ total: 30, page: 9, pageCount: 2 }), 2)
  assert.equal(pageBeyondEnd({ total: 30, page: 2, pageCount: 2 }), null)
  assert.equal(pageBeyondEnd({ total: 0, page: 3, pageCount: 0 }), null)
})

test('matched ranges become text parts', () => {
  assert.deepEqual(splitByRanges('abcdef', [[4, 5], [1, 3]]).map((p) => (p.mark ? `[${p.text}]` : p.text)).join(''), 'a[bc]d[e]f')
  assert.deepEqual(splitByRanges('ab', [[0, 9]]), [{ text: 'ab', mark: true }])
})
