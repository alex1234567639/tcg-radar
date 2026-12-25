import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  addPaste, applyCheck, dateError, dropPage, emptyPasteDraft, groupOf, isDoubtful, MAX_PASTE_ROWS, needsSoldWord, newGround,
  pasteTokens, pasteTotals, plainTextKind, previewBody, recordBody, rowErrors, setCard, setChoice, setDate, setGrade, shareDate, titleNumber,
  type PasteNode,
} from '../app/composables/useAdminPaste.ts'
import { formatSoldOn } from '../app/composables/useAdminForm.ts'
import { importName } from '../app/composables/useAdminText.ts'
import type { CardSummary, PastePreviewItem } from '../app/types/api.ts'
import type { PastedListing } from '../../backend/src/core/paste-listings.ts'

const TODAY = '2026-12-25'
const text = (value: string): PasteNode => ({ nodeType: 3, nodeName: '#text', nodeValue: value, childNodes: [] })
const el = (name: string, attributes: Record<string, string>, ...childNodes: PasteNode[]): PasteNode =>
  ({ nodeType: 1, nodeName: name.toUpperCase(), nodeValue: null, childNodes, getAttribute: (n) => attributes[n] ?? null })

const listing = (listingId: string, change: Partial<PastedListing> = {}): PastedListing => ({
  platformId: 'mercari', listingId, url: `https://jp.mercari.com/item/${listingId}`, title: `虛構 ${listingId}`, priceJpy: 5000, soldOn: null, soldOnApprox: false, soldStated: true, ...change,
})
const card = (id: string): CardSummary => ({ id, cardNumber: 'DEMO2-JP001', series: 2, rarity: 'relief', names: { 'zh-TW': '虛構', ja: null, en: null }, plateGlyph: '虛', image: null })
const answer = (change: Partial<PastePreviewItem> = {}): PastePreviewItem => ({
  state: 'new', existingId: null, verdict: 'needs_review', reasons: ['CARD_NUMBER_NOT_FOUND'], grade: 'PSA-10', cardId: null, candidates: [card('1')], matchedBy: 'name', ...change,
})
const ACCEPTED = answer({ verdict: 'accepted', reasons: [], cardId: '1', matchedBy: 'number' })
const paste = (...listings: PastedListing[]) => ({ listings, unreadable: 0, problem: null })
function rowsOf(...answers: PastePreviewItem[]) {
  const draft = emptyPasteDraft()
  addPaste(draft, paste(...answers.map((_, i) => listing(`m${i}`))))
  draft.rows.forEach((row, i) => applyCheck(row, answers[i]!))
  return draft
}

test('a page becomes tokens, with scripts and unsafe links left out', () => {
  const page = el('body', {},
    el('script', {}, text('alert(1)')), el('style', {}, text('a{}')), el('svg', {}, text('x')),
    el('div', {}, el('a', { href: 'https://jp.mercari.com/item/m1' }, el('img', { alt: ' 虛構 ', src: 'x' }), text(' 標題\n  一 '))),
    el('a', { href: ' java\tscript:alert(1)' }, text('壞')),
    el('span', { style: 'color: red; display: flex' }, text('¥')), text('1,000'))
  assert.deepEqual(pasteTokens(page), [
    { type: 'break' }, { type: 'link', href: 'https://jp.mercari.com/item/m1' }, { type: 'image', alt: '虛構' }, { type: 'text', text: ' 標題 一 ' }, { type: 'endlink' },
    { type: 'break' }, { type: 'text', text: '壞' }, { type: 'break' }, { type: 'text', text: '¥' }, { type: 'break' }, { type: 'text', text: '1,000' },
  ])
})

test('very deep nesting does not overflow', () => {
  let node = text('底')
  for (let i = 0; i < 50_000; i++) node = el('span', {}, node)
  assert.deepEqual(pasteTokens(node), [{ type: 'text', text: '底' }])
})

test('an address, plain text and nothing are told apart', () => {
  assert.equal(plainTextKind(' \n'), 'empty')
  assert.equal(plainTextKind('https://jp.mercari.com/search?status=sold_out\n'), 'address')
  assert.equal(plainTextKind('虛構 https://example.com'), 'text')
})

test('pages add up, and a listing seen twice stays one row', () => {
  const draft = emptyPasteDraft()
  addPaste(draft, paste(listing('m1', { soldStated: false, priceJpy: null }), listing('m2')))
  const second = addPaste(draft, paste(listing('m1', { soldOn: '2026-12-01' }), listing('m3')))!
  assert.deepEqual([second.found, second.repeated, draft.rows.length], [2, 1, 3])
  assert.deepEqual([draft.rows[0]!.soldOn, draft.rows[0]!.listing.priceJpy, draft.rows[0]!.listing.soldStated], ['2026-12-01', 5000, true])
  dropPage(draft, second.id)
  assert.deepEqual(draft.rows.map((r) => r.listing.listingId), ['m1', 'm2'])
})

test('more than one request can hold is refused as a whole', () => {
  const draft = emptyPasteDraft()
  addPaste(draft, paste(...Array.from({ length: MAX_PASTE_ROWS }, (_, i) => listing(`m${i}`))))
  assert.equal(addPaste(draft, paste(listing('mx'))), null)
  assert.equal(draft.rows.length, MAX_PASTE_ROWS)
})

test('only certain rows start ticked; suggestions wait, rejected ones are skipped', () => {
  const draft = rowsOf(ACCEPTED, answer(), answer({ candidates: [] }), answer({ grade: null }), answer({ verdict: 'rejected', reasons: ['LOT'] }), answer({ state: 'recorded', existingId: '9' }))
  assert.deepEqual(draft.rows.map(groupOf), ['ready', 'confirm', 'choose', 'choose', 'skip', 'known'])
  assert.deepEqual(draft.rows.map((r) => r.choice), ['sale', null, null, null, 'dismiss', null])
  assert.deepEqual(pasteTotals(draft.rows), { sale: 1, review: 3, dismiss: 1, leave: 0 })
})

test('several candidates are never chosen for the owner, and a contradicted card is marked', () => {
  const [several, contradicted] = rowsOf(answer({ candidates: [card('1'), card('2')] }), answer({ reasons: ['RARITY_MISMATCH'] })).rows
  assert.equal(several!.cardId, null)
  setChoice(several!, 'sale')
  assert.equal(several!.choice, null)
  assert.equal(isDoubtful(contradicted!), true)
})

test('choosing the missing part ticks the row, taking it away unticks it', () => {
  const [row] = rowsOf(answer({ candidates: [], grade: null })).rows
  setCard(row!, card('7'))
  assert.equal(row!.choice, null)
  setGrade(row!, 'PSA-9')
  assert.equal(row!.choice, 'sale')
  setGrade(row!, null)
  assert.equal(row!.choice, null)
})

test('a second check keeps what the owner decided and updates the rest', () => {
  const [mine, untouched] = rowsOf(answer(), answer({ candidates: [] })).rows
  setChoice(mine!, 'dismiss')
  applyCheck(mine!, ACCEPTED)
  applyCheck(untouched!, ACCEPTED)
  assert.deepEqual([mine!.choice, untouched!.choice], ['dismiss', 'sale'])
})

test('one day for all is approximate, can be redone, and leaves dates given one by one', () => {
  const { rows } = rowsOf(ACCEPTED, ACCEPTED, ACCEPTED)
  setDate(rows[0]!, '2026-12-03', false)
  assert.equal(shareDate(rows, '2026-12-20'), 2)
  assert.equal(shareDate(rows, '2026-12-21'), 2)
  assert.deepEqual(rows.map((r) => [r.soldOn, r.soldOnApprox]), [['2026-12-03', false], ['2026-12-21', true], ['2026-12-21', true]])
  assert.equal(formatSoldOn('2026-12-21', true, TODAY), '約 12/21')
})

test('nothing goes out without a date and a price, wherever it goes', () => {
  const draft = emptyPasteDraft()
  addPaste(draft, paste(listing('m1', { priceJpy: null })))
  const row = draft.rows[0]!
  applyCheck(row, answer({ verdict: 'rejected' }))
  assert.deepEqual(rowErrors(row, TODAY).map((e) => e.field), ['soldOn', 'priceJpy'])
  assert.deepEqual(previewBody([row], TODAY).rows[0], { platformId: 'mercari', listingId: 'm1', title: '虛構 m1', priceJpy: null, soldOn: null, soldOnApprox: false })
  setDate(row, '2026-12-01', true)
  row.price = '¥12,000'
  assert.deepEqual(rowErrors(row, TODAY), [])
  row.price = 'x'
  setChoice(row, 'leave')
  assert.deepEqual(rowErrors(row, TODAY), [])
  assert.equal(dateError('2026-12-26', TODAY)?.code, 'FUTURE_DATE')
})

test('what is not called sold needs the owner\'s word for one of its pages', () => {
  const draft = emptyPasteDraft()
  const page = addPaste(draft, paste(listing('m1', { soldStated: false }), listing('m2')))!
  draft.rows.forEach((r) => applyCheck(r, ACCEPTED))
  assert.deepEqual(draft.rows.map((r) => needsSoldWord(r, draft.pages)), [true, false])
  setChoice(draft.rows[0]!, null)
  assert.equal(needsSoldWord(draft.rows[0]!, draft.pages), true)
  setChoice(draft.rows[0]!, 'dismiss')
  assert.equal(needsSoldWord(draft.rows[0]!, draft.pages), false)
  setChoice(draft.rows[0]!, 'sale')
  draft.pages.find((p) => p.id === page.id)!.soldConfirmed = true
  assert.equal(needsSoldWord(draft.rows[0]!, draft.pages), false)
})

test('a platform with nothing known in the paste is new ground', () => {
  assert.deepEqual(newGround(rowsOf(answer(), answer()).rows), ['mercari'])
  assert.deepEqual(newGround(rowsOf(answer(), answer({ state: 'dismissed' })).rows), [])
})

test('every open row goes to exactly one list, always as real data', () => {
  const { rows } = rowsOf(ACCEPTED, answer(), answer({ verdict: 'rejected' }), answer({ state: 'pending' }), answer())
  shareDate(rows, '2026-12-20')
  setChoice(rows[4]!, 'leave')
  const { body, sent } = recordBody(rows)
  assert.equal(body.isDemo, false)
  assert.deepEqual([body.sales.length, body.reviews.length, body.dismissed.length], [1, 1, 1])
  assert.deepEqual(body.sales[0], { platformId: 'mercari', listingId: 'm0', title: '虛構 m0', priceJpy: 5000, soldOn: '2026-12-20', soldOnApprox: true, cardId: '1', grade: 'PSA-10' })
  assert.equal(sent.dismissed[0], rows[2])
})

test('names a paste by where it came from, and reads a card number for the add link', () => {
  assert.equal(importName({ source: 'paste', fileName: null, id: '3' }), '貼上 #3')
  assert.equal(importName({ source: 'csv', fileName: 'a.csv', id: '3' }), 'a.csv')
  assert.equal(titleNumber('PSA10 虛構 ＤＥＭＯ９-ＪＰ０１８'), 'DEMO9-JP018')
  assert.equal(titleNumber('虛構'), null)
})
