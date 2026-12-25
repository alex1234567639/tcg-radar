import assert from 'node:assert/strict'
import test from 'node:test'
import type { AdminSale, CardSummary } from '../app/types/api.ts'
import { changedSaleFields, checkSaleEdit, mergeSale, saleToDraft } from '../app/composables/useAdminSale.ts'

const TODAY = '2026-12-25'
const card = (id: string) => ({ id, cardNumber: `DEMO2-JP00${id}` }) as CardSummary
const sale: AdminSale = {
  id: '9', cardId: '1', card: card('1'), grade: 'PSA-10', priceJpy: 198000, soldOn: '2026-12-20', soldOnApprox: true,
  platform: { id: 'mercari', name: 'メルカリ' }, url: 'https://example.com/1', linkStatus: 'unknown', isDemo: true,
  listingId: 'm1', title: null, importId: null, linkCheckedAt: null, createdAt: '2026-12-21T00:00:00Z', version: 'v1',
}

test('a sale just opened has no changes, and another way to write the same is none', () => {
  const draft = saleToDraft(sale)
  assert.deepEqual(changedSaleFields(draft, sale), [])
  assert.deepEqual(changedSaleFields({ ...draft, price: '¥198,000', title: '  ', url: ' https://example.com/1 ' }, sale), [])
  assert.deepEqual(changedSaleFields({ ...draft, price: '198001', soldOnApprox: false, linkStatus: 'dead' }, sale), ['soldOnApprox', 'price', 'linkStatus'])
})

test('the request holds every field but demo or real', () => {
  assert.deepEqual(checkSaleEdit({ ...saleToDraft(sale), linkStatus: 'dead' }, 'v1', TODAY).body, {
    cardId: '1', grade: 'PSA-10', soldOn: '2026-12-20', soldOnApprox: true, priceJpy: 198000, platformId: 'mercari',
    listingId: 'm1', url: 'https://example.com/1', title: null, linkStatus: 'dead', version: 'v1',
  })
  const wrong = checkSaleEdit({ ...saleToDraft(sale), price: '0', soldOn: '2026-12-26' }, 'v1', TODAY)
  assert.deepEqual([wrong.body, wrong.errors.map((e) => e.field)], [null, ['soldOn', 'priceJpy']])
})

test('a change made elsewhere is taken over, except where it was edited here', () => {
  const now: AdminSale = { ...sale, cardId: '2', card: card('2'), priceJpy: 150000, linkStatus: 'dead', version: 'v2' }
  const mine = { ...saleToDraft(sale), price: '120000', title: '新標題', linkStatus: 'dead' as const }
  const { draft, conflicts } = mergeSale(mine, sale, now)
  assert.deepEqual([draft.cardId, draft.card?.id, draft.price, draft.title, draft.linkStatus], ['2', '2', '120000', '新標題', 'dead'])
  assert.deepEqual(conflicts, ['price'])
  assert.deepEqual(changedSaleFields(draft, now), ['price', 'title'])
  // A card picked here brings its own data along.
  assert.equal(mergeSale({ ...saleToDraft(sale), cardId: '3', card: card('3') }, sale, now).draft.card?.id, '3')
})
