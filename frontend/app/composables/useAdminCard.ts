// Pure helpers of the card catalogue pages. No Nuxt imports, so node --test can load this file.
import type { AdminCard, AdminCardInput, FieldError, OtherRarities, Rarity } from '../types/api.ts'
import { formatCardNumber, parseCardNumber } from '../../../backend/src/core/card-number.ts'
import { looseCardNumber, readCard } from '../../../backend/src/core/import-cards.ts'
import { normalizeText } from '../../../backend/src/core/normalize.ts'
import { csvText } from './useAdminForm.ts'
import { CARD_CSV_COLUMNS } from './useAdminText.ts'

export const SERIES = [2, 3, 4, 5, 6, 7] as const

export interface CardForm {
  cardNumber: string
  series: number | null
  rarity: Rarity | null
  zh: string
  ja: string
  en: string
  aliases: string[]
  /** Typed but not added yet. Counts as added when the form is sent. */
  aliasText: string
  glyph: string
  otherRarities: OtherRarities
}

export const emptyCardForm = (keep: Partial<CardForm> = {}): CardForm => ({
  cardNumber: '', series: null, rarity: null, zh: '', ja: '', en: '', aliases: [], aliasText: '', glyph: '', otherRarities: 'unknown', ...keep,
})

export const cardToForm = (card: AdminCard): CardForm => emptyCardForm({
  cardNumber: card.cardNumber,
  series: card.series,
  rarity: card.rarity,
  zh: card.names['zh-TW'] ?? '',
  ja: card.names.ja ?? '',
  en: card.names.en ?? '',
  aliases: [...card.aliases],
  glyph: card.plateGlyphOverride ?? '',
  otherRarities: card.otherRarities,
})

/** The standard spelling of a Japanese card number, or null. */
export function readCardNumber(text: string): string | null {
  const n = parseCardNumber(text)
  return n && (n.region === '' || n.region === 'JP') ? formatCardNumber(n) : null
}
/** With or without JP is one number: a sale written without it matches both. */
export const sameNumber = (a: string, b: string): boolean => looseCardNumber(a) === looseCardNumber(b)

/** 'TDGS-JP040' -> 'TDGS-JP', the part the next card of a set starts with. */
export function numberPrefix(cardNumber: string): string {
  const n = parseCardNumber(cardNumber)
  return n ? `${n.prefix}-${n.region}` : ''
}

const firstCharacter = (text: string): string => [...text.trim()][0] ?? ''
export const defaultGlyph = (form: CardForm): string => firstCharacter(form.zh)
export const shownGlyph = (form: CardForm): string => firstCharacter(form.glyph) || defaultGlyph(form)

/** Adds what was typed. '|' separates several, as in the CSV. Spellings a search cannot tell apart count as one. */
export function addAliases(aliases: readonly string[], text: string): string[] {
  const known = new Set(aliases.map(normalizeText))
  const added: string[] = []
  for (const alias of text.split('|').map((a) => a.trim()).filter(Boolean)) {
    if (known.has(normalizeText(alias))) continue
    known.add(normalizeText(alias))
    added.push(alias)
  }
  return [...aliases, ...added]
}

/** Checks what can be told without the server, by the server's own rules. `body` is null when something is wrong. */
export function checkCard(form: CardForm): { errors: FieldError[], body: AdminCardInput | null } {
  const { card, errors } = readCard({
    cardNumber: form.cardNumber,
    series: form.series,
    rarity: form.rarity,
    names: { 'zh-TW': form.zh, ja: form.ja, en: form.en },
    aliases: addAliases(form.aliases, form.aliasText),
    plateGlyphOverride: form.glyph,
    otherRarities: form.otherRarities,
  })
  return { errors, body: card }
}

/** Names of the fields that differ from the saved card. */
export function changedFields(form: CardForm, card: AdminCard): string[] {
  const was = cardToForm(card)
  const same = (a: string, b: string) => a.trim() === b
  return [
    (readCardNumber(form.cardNumber) ?? form.cardNumber) !== was.cardNumber && '卡號',
    form.rarity !== was.rarity && '稀有度',
    form.series !== was.series && '期別',
    form.otherRarities !== was.otherRarities && '其他稀有度',
    !same(form.zh, was.zh) && '中文名',
    !same(form.ja, was.ja) && '日文名',
    !same(form.en, was.en) && '英文名',
    JSON.stringify(addAliases(form.aliases, form.aliasText)) !== JSON.stringify(was.aliases) && '俗稱',
    !same(form.glyph, was.glyph) && '代表字',
  ].filter((name) => name !== false)
}

/** Which names a card lacks, for the catalogue list. */
export const missingNames = (card: AdminCard): string[] =>
  ([['zh-TW', '中文名'], ['ja', '日文名'], ['en', '英文名']] as const).filter(([locale]) => !card.names[locale]).map(([, label]) => label)

/** The page that adds a card, with the number filled in when there is one to fill in. */
export function newCardLink(text: string | null | undefined): string {
  const cardNumber = text ? readCardNumber(text) : null
  return cardNumber ? `/admin/cards/new?number=${encodeURIComponent(cardNumber)}` : '/admin/cards/new'
}

/** Header plus one invented row, every column filled in. */
export function cardCsvTemplate(): string {
  const example = {
    // Not a card of the demo catalogue: left in the file by mistake, it must not overwrite one.
    cardNumber: 'DEMO0-JP999',
    rarity: 'relief',
    series: '2',
    'names.zh-TW': '虛構示範卡，匯入前請刪掉這一列',
    'names.ja': '架空のサンプルカード',
    'names.en': 'Fictional sample card',
    aliases: '示範卡|範例卡',
    plateGlyphOverride: '示',
    otherRarities: 'unknown',
  }
  return csvText([CARD_CSV_COLUMNS.map((c) => c.names[0]), CARD_CSV_COLUMNS.map((c) => example[c.column])])
}
