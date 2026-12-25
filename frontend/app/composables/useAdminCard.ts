// Pure helpers of the card catalogue pages. No Nuxt imports, so node --test can load this file.
import type { AdminCard, AdminCardInput, FieldError, OtherRarities, Rarity } from '../types/api.ts'
import { formatCardNumber, parseCardNumber } from '../../../backend/src/core/card-number.ts'
import { looseCardNumber, readCard } from '../../../backend/src/core/import-cards.ts'
import { normalizeText } from '../../../backend/src/core/normalize.ts'
import { csvText } from './useAdminForm.ts'
import { CARD_CSV_COLUMNS, OTHER_RARITIES_TEXT, RARITY_TEXT } from './useAdminText.ts'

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
  /** The set code `series` was filled in or carried over for. Null: picked by hand, or none. */
  seriesFrom: string | null
}

export const emptyCardForm = (keep: Partial<CardForm> = {}): CardForm => ({
  cardNumber: '', series: null, rarity: null, zh: '', ja: '', en: '', aliases: [], aliasText: '', glyph: '', otherRarities: 'unknown', seriesFrom: null, ...keep,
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
  seriesFrom: card.setCode,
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

/** The set code of a number that may still be half typed: 'DEMO2-J' -> 'DEMO2'. */
export const typedSetCode = (text: string): string | null =>
  readCardNumber(text)?.split('-')[0] ?? /^([A-Z0-9]{2,6}) ?-/.exec(normalizeText(text))?.[1] ?? null

/** A series that was not picked by hand belongs to its set code and does not follow the number to another. */
export function dropStaleSeries(form: CardForm): void {
  const code = typedSetCode(form.cardNumber)
  if (code && form.seriesFrom && code !== form.seriesFrom) Object.assign(form, { series: null, seriesFrom: null })
}

/** What the catalogue says about the series of a number. `own` is the card being edited. */
export interface KnownSeries {
  /** Of the same number in the other rarity: always the same. */
  twin: number | null
  /** Of the other cards of the set. Usually one, but a few codes were used again in a later series. */
  inSet: number[]
}
export function knownSeries(number: string, others: readonly AdminCard[]): KnownSeries {
  const code = number.split('-')[0]
  return {
    twin: others.find((c) => sameNumber(c.cardNumber, number))?.series ?? null,
    inSet: [...new Set(others.filter((c) => c.setCode === code).map((c) => c.series))].sort(),
  }
}

/** Fills in the series of a number, unless one was picked by hand. Left open when the set has several. */
export function fillSeries(form: CardForm, number: string, known: KnownSeries, own?: AdminCard): void {
  if (form.series && !form.seriesFrom) return
  const code = number.split('-')[0]!
  const kept = own && (sameNumber(own.cardNumber, number) || (code === own.setCode && !known.inSet.length)) ? own.series : null
  const series = kept ?? known.twin ?? (known.inSet.length === 1 ? known.inSet[0]! : null)
  if (series) Object.assign(form, { series, seriesFrom: code })
  else if (known.inSet.length) Object.assign(form, { series: null, seriesFrom: null })
}

/**
 * What to search the catalogue for to find every card of one number. Without JP, both spellings are exact
 * matches, which come first: with JP, a card written without it is not found at all.
 */
export const numberQuery = (cardNumber: string): string => looseCardNumber(cardNumber)

/** Why a sale row found no card, given the cards near its number. `wanted` is in the standard spelling. */
export function missingPrint(wanted: string, cards: readonly AdminCard[]):
  | { kind: 'rarity', have: Rarity, missing: Rarity }
  | { kind: 'spelling', cardNumber: string }
  | { kind: 'listed' }
  | null {
  const near = cards.filter((c) => sameNumber(c.cardNumber, wanted))
  // As the importer matches: a number written with JP matches only that spelling.
  const exact = parseCardNumber(wanted)?.region === 'JP' ? near.filter((c) => c.cardNumber === wanted) : near
  if (!exact.length) return near[0] ? { kind: 'spelling', cardNumber: near[0].cardNumber } : null
  const have = exact[0]!.rarity
  if (exact.some((c) => c.rarity !== have)) return { kind: 'listed' }
  return { kind: 'rarity', have, missing: have === 'relief' ? 'holographic' : 'relief' }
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

export const FIELD_LABELS = {
  cardNumber: '卡號', rarity: '稀有度', series: '期別', otherRarities: '其他稀有度',
  zh: '中文名', ja: '日文名', en: '英文名', aliases: '俗稱', glyph: '代表字',
} as const
export type CardFieldKey = keyof typeof FIELD_LABELS
const FIELD_KEYS = Object.keys(FIELD_LABELS) as CardFieldKey[]

/** A field as it would be saved, to compare two forms. */
function savedValue(form: CardForm, key: CardFieldKey): string {
  if (key === 'cardNumber') return readCardNumber(form.cardNumber) ?? form.cardNumber
  if (key === 'aliases') return JSON.stringify(addAliases(form.aliases, form.aliasText))
  return String(form[key]).trim()
}
export const sameField = (a: CardForm, b: CardForm, key: CardFieldKey): boolean => savedValue(a, key) === savedValue(b, key)

/** Names of the fields that differ from the saved card. */
export function changedFields(form: CardForm, card: AdminCard): string[] {
  const was = cardToForm(card)
  return FIELD_KEYS.filter((key) => !sameField(form, was, key)).map((key) => FIELD_LABELS[key])
}

/**
 * The card was changed elsewhere while `form` was being edited from `base`. Fields left alone follow
 * `current`, edited ones stay. `conflicts` are those that both sides changed, to different values.
 */
export function mergeCard(form: CardForm, base: AdminCard, current: AdminCard): { form: CardForm, conflicts: CardFieldKey[] } {
  const was = cardToForm(base)
  const now = cardToForm(current)
  const merged: CardForm = { ...now }
  const conflicts: CardFieldKey[] = []
  for (const key of FIELD_KEYS) {
    // The series of a card that is being moved to another set goes with the new number.
    const moving = key === 'series' && typedSetCode(form.cardNumber) !== base.setCode
    if (sameField(form, was, key) && !moving) continue
    Object.assign(merged, { [key]: form[key] })
    if (key === 'aliases') merged.aliasText = form.aliasText
    if (key === 'series') merged.seriesFrom = form.seriesFrom
    if (!sameField(form, was, key) && !sameField(now, was, key) && !sameField(now, form, key)) conflicts.push(key)
  }
  return { form: merged, conflicts }
}

/** A saved value as it reads in the form. */
export function fieldValueText(card: AdminCard, key: CardFieldKey): string {
  const form = cardToForm(card)
  if (key === 'series') return `第 ${form.series} 期`
  if (key === 'rarity') return RARITY_TEXT[card.rarity]
  if (key === 'otherRarities') return OTHER_RARITIES_TEXT[card.otherRarities]
  if (key === 'aliases') return form.aliases.join('、') || '空白'
  return form[key] || '空白'
}

/** Which names a card lacks, for the catalogue list. */
export const missingNames = (card: AdminCard): string[] =>
  ([['zh-TW', '中文名'], ['ja', '日文名'], ['en', '英文名']] as const).filter(([locale]) => !card.names[locale]).map(([, label]) => label)

/** The page that adds a card, with the number and rarity filled in when there is one to fill in. */
export function newCardLink(text: string | null | undefined, rarity?: Rarity | null): string {
  const cardNumber = text ? readCardNumber(text) : null
  if (!cardNumber) return '/admin/cards/new'
  return `/admin/cards/new?number=${encodeURIComponent(cardNumber)}${rarity ? `&rarity=${rarity}` : ''}`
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
