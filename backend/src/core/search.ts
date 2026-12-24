import { parseCardNumber } from './card-number.ts';
import { compareIds } from './ids.ts';
import { normalizeText } from './normalize.ts';

export type NameLocale = 'zh-TW' | 'ja' | 'en';
export type MatchKind = 'exact' | 'prefix' | 'substring';
export type MatchField = 'cardNumber' | 'name' | 'alias';

export interface SearchableCard {
  id: string;
  cardNumber: string;
  rarity: string;
  names: Partial<Record<NameLocale, string>>;
  aliases: readonly string[];
  /** Sales in the last 180 days over all companies and grades, from one dataset. Orders equal matches. */
  recentSaleCount: number;
}

export interface FieldMatch {
  field: MatchField;
  /** Set for names only. */
  locale: NameLocale | null;
  /** The original text that matched, e.g. the nickname to show. */
  text: string;
  kind: MatchKind;
  /** Parts of `text` to underline, as [start, end) for String.prototype.slice. */
  ranges: readonly (readonly [number, number])[];
}

export interface SearchHit {
  cardId: string;
  /** Every field that matched, best first. */
  matches: readonly [FieldMatch, ...FieldMatch[]];
}

export const SUGGESTION_LIMIT = 6;

// ---------- search key ----------

interface Folded {
  key: string;
  /** For each UTF-16 unit of `key`, the part of the original text it came from. */
  sources: readonly (readonly [number, number])[];
}

// A character with its combining or half-width voicing marks, which normalize together: ｶ + ﾞ.
const CLUSTER = /.[\u0300-\u036F\u3099\u309A\uFF9E\uFF9F]*/gsu;
const SEPARATOR = /[-・·•‧∙⋅\s]/g;
const LATIN = /[A-Z0-9]/;

const toHiragana = (s: string): string =>
  s.replace(/[ァ-ヶヽヾ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

function fold(text: string): Folded {
  const parts = [...text.matchAll(CLUSTER)].map((m) => ({
    value: toHiragana(normalizeText(m[0]).replace(SEPARATOR, '')),
    source: [m.index, m.index + m[0].length] as const,
  })).filter((p) => p.value !== '');
  let key = '';
  const sources: (readonly [number, number])[] = [];
  parts.forEach(({ value, source }, i) => {
    // As in normalizeText, a long-vowel mark between Latin letters or digits stands for a hyphen.
    if (value === 'ー' && LATIN.test(key.slice(-1)) && LATIN.test(parts[i + 1]?.value[0] ?? '')) return;
    key += value;
    for (let n = 0; n < value.length; n++) sources.push(source);
  });
  return { key, sources };
}

/** Text without differences of width, case, kana type, spaces, middle dots and dashes. */
export function searchKey(text: string): string {
  return fold(text).key;
}

function toRanges(text: string, { sources }: Folded, start: number, end: number): [number, number][] {
  const ranges: [number, number][] = [];
  for (const [from, to] of sources.slice(start, end)) {
    const last = ranges.at(-1);
    // Join across separators, which are part of what the visitor sees as matching.
    if (last && (from <= last[1] || searchKey(text.slice(last[1], from)) === '')) last[1] = Math.max(last[1], to);
    else ranges.push([from, to]);
  }
  return ranges;
}

// ---------- index and matching ----------

interface IndexedField {
  field: MatchField;
  locale: NameLocale | null;
  text: string;
  /** Alternatives; card numbers also have one without the JP region. */
  folded: readonly Folded[];
}

interface IndexedCard {
  card: SearchableCard;
  fields: readonly IndexedField[];
}

export type SearchIndex = readonly IndexedCard[];

function foldCardNumber(cardNumber: string): Folded[] {
  const full = fold(cardNumber);
  const n = parseCardNumber(cardNumber);
  if (n?.region !== 'JP') return [full];
  const at = n.prefix.length;
  return [full, {
    key: full.key.slice(0, at) + full.key.slice(at + 2),
    sources: [...full.sources.slice(0, at), ...full.sources.slice(at + 2)],
  }];
}

/** Build once per catalogue load; searching does not normalize the cards again. */
export function buildSearchIndex(cards: Iterable<SearchableCard>): SearchIndex {
  return [...cards].map((card) => {
    const fields: IndexedField[] = [
      { field: 'cardNumber', locale: null, text: card.cardNumber, folded: foldCardNumber(card.cardNumber) },
    ];
    for (const locale of ['zh-TW', 'ja', 'en'] as const) {
      const text = card.names[locale];
      if (text !== undefined) fields.push({ field: 'name', locale, text, folded: [fold(text)] });
    }
    for (const text of card.aliases) fields.push({ field: 'alias', locale: null, text, folded: [fold(text)] });
    return { card, fields };
  });
}

const KIND_ORDER: Readonly<Record<MatchKind, number>> = { exact: 0, prefix: 1, substring: 2 };

function matchField({ field, locale, text, folded }: IndexedField, key: string): FieldMatch | null {
  let best: FieldMatch | null = null;
  for (const f of folded) {
    const at = f.key.indexOf(key);
    if (at < 0) continue;
    const kind = at > 0 ? 'substring' : f.key.length === key.length ? 'exact' : 'prefix';
    if (best && KIND_ORDER[best.kind] <= KIND_ORDER[kind]) continue;
    best = { field, locale, text, kind, ranges: toRanges(text, f, at, at + key.length) };
  }
  return best;
}

/** 0 exact card number, 1 exact name or nickname, 2 prefix, 3 substring. */
function tier(match: FieldMatch): number {
  if (match.kind === 'exact') return match.field === 'cardNumber' ? 0 : 1;
  return KIND_ORDER[match.kind] + 1;
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
// Two prints of one number: relief first, the order used by the filter panel.
const RARITY_ORDER = ['relief', 'holographic'];

/** All matching cards, best first. An empty query, or one of separators only, matches nothing. */
export function searchCards(index: SearchIndex, query: string): SearchHit[] {
  const key = searchKey(query);
  if (key === '') return [];
  const found: { card: SearchableCard; tier: number; hit: SearchHit }[] = [];
  for (const { card, fields } of index) {
    // The sort is stable, so equal matches keep the order: number, zh-TW, ja, en, nicknames.
    const [first, ...rest] = fields
      .map((f) => matchField(f, key))
      .filter((m) => m !== null)
      .sort((a, b) => tier(a) - tier(b));
    if (first) found.push({ card, tier: tier(first), hit: { cardId: card.id, matches: [first, ...rest] } });
  }
  return found
    .sort((a, b) =>
      a.tier - b.tier ||
      b.card.recentSaleCount - a.card.recentSaleCount ||
      compareText(a.card.cardNumber, b.card.cardNumber) ||
      RARITY_ORDER.indexOf(a.card.rarity) - RARITY_ORDER.indexOf(b.card.rarity) ||
      compareIds(a.card.id, b.card.id))
    .map((f) => f.hit);
}

/** Suggestions start at two letters or digits, or at one character of Chinese or Japanese. */
export function isLongEnoughToSuggest(query: string): boolean {
  const key = searchKey(query);
  return key.length >= 2 || (key !== '' && !/^[\u0000-\u024F]$/.test(key));
}

/** "青眼白龍 PSA10" -> "青眼白龍", for the no-results hint. Null when there is no grade or nothing else. */
export function withoutGrade(query: string): string | null {
  const text = query.normalize('NFKC');
  const rest = text
    .replace(/(?<![A-Z])(?:PSA|ARS)[\s-]*(?:10\+?|[1-9](?:\.5)?)(?![\d.])/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return rest === text.replace(/\s+/g, ' ').trim() || searchKey(rest) === '' ? null : rest;
}
