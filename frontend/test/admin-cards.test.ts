import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_CARD_TEXT_LENGTH, planCardImport } from '../../backend/src/core/import-cards.ts'
import {
  addAliases, cardCsvTemplate, cardToForm, changedFields, checkCard, defaultGlyph, emptyCardForm, missingNames, newCardLink,
  numberPrefix, readCardNumber, sameNumber, shownGlyph, type CardForm,
} from '../app/composables/useAdminCard.ts'
import { CARD_CSV_COLUMNS, cardValueText, fieldErrorText, inputErrorText } from '../app/composables/useAdminText.ts'
import type { AdminCard } from '../app/types/api.ts'

const card: AdminCard = {
  id: '12', cardNumber: 'DEMO2-JP001', setCode: 'DEMO2', series: 2, rarity: 'relief',
  names: { 'zh-TW': '虛構龍', ja: '架空竜', en: null }, aliases: ['小龍'],
  plateGlyph: '虛', plateGlyphOverride: null, otherRarities: 'unknown', image: null, saleCount: 0,
}
const form = (change: Partial<CardForm> = {}): CardForm => ({ ...cardToForm(card), ...change })
const codes = (change: Partial<CardForm>) => checkCard(form(change)).errors.map((e) => `${e.field}:${e.code}`)
const empty = { cards: [], setSeries: new Map() }

test('a form becomes the whole body, in the standard spelling, with the nickname still in the box', () => {
  assert.deepEqual(checkCard(form({ cardNumber: ' ｄｅｍｏ２－ｊｐ００１ ', en: ' Dragon ', aliasText: '阿龍' })).body, {
    cardNumber: 'DEMO2-JP001', series: 2, rarity: 'relief', names: { 'zh-TW': '虛構龍', ja: '架空竜', en: 'Dragon' },
    aliases: ['小龍', '阿龍'], plateGlyphOverride: null, otherRarities: 'unknown',
  })
})

test('every problem is found before sending, and reads as Chinese', () => {
  const { errors, body } = checkCard(emptyCardForm())
  assert.equal(body, null)
  assert.deepEqual(errors.map((e) => `${e.field}:${e.code}`), ['cardNumber:MISSING_VALUE', 'series:MISSING_VALUE', 'rarity:MISSING_VALUE', 'names.zh-TW:MISSING_NAME'])
  assert.deepEqual(errors.map(fieldErrorText), ['還沒填卡號', '還沒選期別', '還沒選稀有度', '中文、日文、英文至少要填一個卡名'])
  assert.deepEqual(codes({ cardNumber: 'DEMO2-EN001' }), ['cardNumber:INVALID_CARD_NUMBER'])
  assert.deepEqual(codes({ glyph: '兩字' }), ['plateGlyphOverride:INVALID_GLYPH'])
  assert.deepEqual(codes({ ja: 'x'.repeat(MAX_CARD_TEXT_LENGTH + 1) }), ['names.ja:INVALID_TEXT'])
  assert.deepEqual(codes({ aliases: Array.from({ length: 21 }, (_, i) => `俗稱${i}`) }), ['aliases:INVALID_TEXT'])
})

test('the next card of a set starts with the same prefix', () => {
  assert.equal(numberPrefix('DEMO2-JP001'), 'DEMO2-JP')
  assert.equal(numberPrefix('DEMO2-JPS01'), 'DEMO2-JP')
  assert.equal(numberPrefix('DEMO2-001'), 'DEMO2-')
  assert.ok(sameNumber('DEMO2-001', 'DEMO2-JP001'))
  assert.ok(!sameNumber('DEMO2-002', 'DEMO2-JP001'))
})

test('the plate shows the chosen character, else the first of the Chinese name', () => {
  assert.equal(shownGlyph(form()), '虛')
  assert.equal(shownGlyph(form({ glyph: '龍' })), '龍')
  assert.equal(defaultGlyph(form({ zh: '𠮷卡' })), '𠮷')
  assert.equal(shownGlyph(form({ zh: '' })), '')
})

test('nicknames are added once, several at a time', () => {
  assert.deepEqual(addAliases(['ABC'], ' ａｂｃ | 阿龍||阿龍 | '), ['ABC', '阿龍'])
})

test('unsaved changes are named', () => {
  assert.deepEqual(changedFields(form({ cardNumber: 'demo2-jp001', zh: '虛構龍 ' }), card), [])
  assert.deepEqual(changedFields(form({ series: 3, en: 'x', aliases: [] }), card), ['期別', '英文名', '俗稱'])
  assert.deepEqual(missingNames(card), ['英文名'])
})

test('only a Japanese card number is carried to the page that adds a card', () => {
  assert.equal(newCardLink('demo9-jp001'), '/admin/cards/new?number=DEMO9-JP001')
  for (const text of [null, '', '虛構龍', 'DEMO9-EN001', '"><script>']) assert.equal(newCardLink(text), '/admin/cards/new')
  assert.equal(readCardNumber('DEMO9'), null)
})

test('the card template passes the real importer', () => {
  const plan = planCardImport(cardCsvTemplate(), empty)
  assert.deepEqual([plan.fileErrors, plan.rowErrors, plan.ignoredColumns], [[], [], []])
  assert.equal(plan.create.length, 1)
  assert.equal(plan.create[0]!.cardNumber, 'DEMO0-JP999')
  assert.equal(plan.create[0]!.aliases.length, 2)
})

test('every column name in the card guide is one the importer reads', () => {
  const body = cardCsvTemplate().split('\r\n')[1]
  const { create } = planCardImport(cardCsvTemplate(), empty)
  for (let i = 0; i < 3; i++) {
    const plan = planCardImport(`${CARD_CSV_COLUMNS.map((c) => c.names[i] ?? c.names[0]).join(',')}\n${body}`, empty)
    assert.deepEqual([plan.fileErrors, plan.ignoredColumns, plan.create], [[], [], create])
  }
  const { fileErrors } = planCardImport('x\n', empty)
  assert.deepEqual(fileErrors.map((e) => e.column).sort(), CARD_CSV_COLUMNS.filter((c) => c.need === 'always').map((c) => c.names[0]).sort())
})

test('every error the importer reports has its own Chinese text', () => {
  const header = 'card_number,rarity,series,name_zh,plate_glyph,other_rarities\n'
  const rows = ['DEMO2-JP001,relief,2,甲,,', 'DEMO2-JP001,relief,2,甲,,', 'DEMO2-JP002,relief,3,乙,,', 'DEMO2-JP003,relief,2,,,', 'DEMO2-JP001,holographic,2,丙,,none', 'x,y,9,甲,兩字,z', ',,,甲,,', '"a']
  const found = planCardImport(header + rows.join('\n'), empty).rowErrors.map((e) => e.code)
  for (const code of ['DUPLICATE_CARD', 'SERIES_CONFLICT', 'MISSING_NAME', 'OTHER_RARITY_EXISTS', 'INVALID_CARD_NUMBER', 'INVALID_RARITY', 'INVALID_SERIES', 'INVALID_GLYPH', 'INVALID_OTHER_RARITIES', 'MISSING_VALUE']) {
    assert.ok(found.includes(code), code)
  }
  for (const code of found) assert.doesNotMatch(inputErrorText(code), /不合規則/, code)
})

test('values before and after a change are readable', () => {
  assert.equal(cardValueText('names.en', null), '空白')
  assert.equal(cardValueText('aliases', '甲|乙'), '甲、乙')
  assert.equal(cardValueText('otherRarities', 'exist'), '還有別種')
})
