import assert from 'node:assert/strict'
import test from 'node:test'
import { importSalesCsv } from '../../backend/src/core/import-csv.ts'
import { checkSale, csvTemplate, formatTokyoTime, safeReturn, safeUrl, type SaleForm } from '../app/composables/useAdminForm.ts'
import { CSV_COLUMNS, fieldErrorText, INPUT_ERROR_TEXT } from '../app/composables/useAdminText.ts'

const TODAY = '2026-12-25'
const options = { now: new Date('2026-12-25T03:00:00Z'), isDemo: true, knownPlatforms: ['demo_market'] }
const form: SaleForm = {
  cardId: '12', grade: 'PSA-10', soldOn: '2026-12-23', price: '¥198,000', platformId: 'demo_market',
  listingId: ' x1 ', url: ' https://example.com/1 ', title: ' ', isDemo: true,
}
const codes = (change: Partial<SaleForm>) => checkSale({ ...form, ...change }, TODAY).errors.map((e) => `${e.field}:${e.code}`)

test('a complete form becomes the request body', () => {
  assert.deepEqual(checkSale(form, TODAY).body, {
    cardId: '12', grade: 'PSA-10', soldOn: '2026-12-23', priceJpy: 198000, platformId: 'demo_market',
    listingId: 'x1', url: 'https://example.com/1', title: null, isDemo: true,
  })
})

test('demo or real has no default, and every empty field is reported at once', () => {
  assert.deepEqual(codes({ isDemo: null }), ['isDemo:MISSING_VALUE'])
  const empty = checkSale({ cardId: null, grade: null, soldOn: '', price: ' ', platformId: '', listingId: '', url: '', title: '', isDemo: null }, TODAY)
  assert.equal(empty.errors.length, 8)
  assert.equal(empty.body, null)
})

test('bad values are caught before sending', () => {
  assert.deepEqual(codes({ price: '12.5' }), ['priceJpy:INVALID_PRICE'])
  assert.deepEqual(codes({ price: '0' }), ['priceJpy:INVALID_PRICE'])
  assert.deepEqual(codes({ soldOn: '2026-12-26' }), ['soldOn:FUTURE_DATE'])
  assert.deepEqual(codes({ url: 'javascript:alert(1)' }), ['url:INVALID_URL'])
})

test('only plain http(s) addresses become links', () => {
  assert.equal(safeUrl('https://example.com/1'), 'https://example.com/1')
  for (const url of ['javascript:alert(1)', ' https://example.com', 'https://a:b@example.com', '//example.com']) assert.equal(safeUrl(url), null)
})

test('after signing in only a back-office address of this site is opened again', () => {
  assert.equal(safeReturn('/admin/reviews?id=31'), '/admin/reviews?id=31')
  assert.equal(safeReturn('/admin'), '/admin')
  for (const path of [null, '', 'admin', '//evil.example/admin', '/\\evil.example', 'https://evil.example/admin', '/administrator', '/admin/../cards', '/admin/%2e%2e/cards', '/admin/login']) {
    assert.equal(safeReturn(path), null, String(path))
  }
})

test('times are shown in Tokyo, with the year when it differs', () => {
  assert.equal(formatTokyoTime('2026-12-24T15:30:00Z', TODAY), '12/25 00:30')
  assert.equal(formatTokyoTime('2025-12-31T14:59:00Z', TODAY), '2025/12/31 23:59')
})

test('the template passes the real importer', () => {
  const result = importSalesCsv(csvTemplate('demo_market', TODAY), options)
  assert.deepEqual([result.fileErrors, result.rowErrors, result.ignoredColumns, result.rows.length], [[], [], [], 1])
  assert.equal(result.rows[0]!.card?.cardNumber, 'DEMO2-JP001')
})

test('every column name in the guide is one the importer reads', () => {
  const row = importSalesCsv(csvTemplate('demo_market', TODAY), options)
  for (let i = 0; i < 3; i++) {
    const header = CSV_COLUMNS.map((c) => c.names[i]).join(',')
    const body = csvTemplate('demo_market', TODAY).split('\r\n')[1]
    const result = importSalesCsv(`${header}\n${body}`, options)
    assert.deepEqual([result.fileErrors, result.ignoredColumns, result.rows], [[], [], row.rows])
  }
  // Missing exactly the columns the guide calls required.
  const { fileErrors } = importSalesCsv('x\n', options)
  assert.deepEqual(fileErrors.map((e) => e.column).sort(), CSV_COLUMNS.filter((c) => c.need === 'always').map((c) => c.names[0]).sort())
})

test('errors read as Chinese, also for codes this version does not know', () => {
  assert.equal(fieldErrorText({ field: 'isDemo', code: 'MISSING_VALUE', value: null }), '還沒選資料種類')
  assert.equal(fieldErrorText({ field: 'url', code: 'INVALID_URL', value: 'x' }), INPUT_ERROR_TEXT.INVALID_URL)
  assert.match(fieldErrorText({ field: 'url', code: 'SOMETHING_NEW', value: 'x' }), /SOMETHING_NEW/)
})
