import { formatCardNumber, parseCardNumber } from './card-number.ts';
import { clean, MAX_ROW_ERRORS, openTable, parseRarity, shorten } from './csv.ts';
import type { ColumnAliases, FileError } from './csv.ts';
import type { Series } from './list-query.ts';
import { normalizeText } from './normalize.ts';
import type { NameLocale } from './search.ts';
import type { OtherRarities, Rarity } from './types.ts';

export interface CardInput {
  cardNumber: string;
  series: Series;
  rarity: Rarity;
  names: Record<NameLocale, string | null>;
  aliases: string[];
  plateGlyphOverride: string | null;
  otherRarities: OtherRarities;
}

export interface ExistingCard extends CardInput {
  id: string;
}

export interface CardFieldError {
  field: string;
  code: string;
  value: string | null;
}

export const MAX_CARD_TEXT_LENGTH = 200;
export const MAX_ALIASES = 20;
export const MAX_CARD_CHANGES = 1000;

const LOCALES: readonly NameLocale[] = ['zh-TW', 'ja', 'en'];
const RARITIES: readonly Rarity[] = ['relief', 'holographic'];
const OTHER_RARITIES: readonly OtherRarities[] = ['none', 'exist', 'unknown'];

// ---------- card numbers ----------

/** 'TDGS-JP040' -> 'TDGS'. Expects the stored form. */
export function setCodeOf(cardNumber: string): string {
  return cardNumber.split('-', 1)[0] ?? '';
}

/** 'TDGS-JP040' -> 'TDGS-040', the key lookupPrints uses. Expects the stored form. */
export function looseCardNumber(cardNumber: string): string {
  return cardNumber.replace(/-JP(?=[A-Z]?\d)/, '-');
}

/**
 * Equal keys mean one card. A sale written without JP matches both 'TDGS-040' and 'TDGS-JP040', so
 * having both in one rarity would leave every such sale without a card.
 */
export function cardKey(cardNumber: string, rarity: Rarity): string {
  return `${looseCardNumber(cardNumber)}/${rarity}`;
}

function readCardNumber(raw: string): string | null {
  // No real number is this long, and parsing is the slowest step for a file of junk.
  const text = raw.trim();
  const n = text.length <= 40 && /\d/.test(text.normalize('NFKC')) ? parseCardNumber(text) : null;
  if (!n || (n.region !== '' && n.region !== 'JP')) return null;
  const stored = formatCardNumber(n);
  if (stored === text) return stored;
  // "00JP835" is readable but the "00-JP835" it stands for is not, and buildCatalogue throws on such a card.
  const again = parseCardNumber(stored);
  return again && formatCardNumber(again) === stored ? stored : null;
}

// ---------- text ----------

// Characters that draw nothing. Left at the start of a name, one would become the plate character.
const LEADING_BLANK = /^[\s\p{Default_Ignorable_Code_Point}]+/u;
// Narrower: a variation selector after the last character belongs to it. The lookbehind keeps this linear.
const TRAILING_BLANK = /(?<![\s\u200B-\u200F\u2060\uFEFF])[\s\u200B-\u200F\u2060\uFEFF]+$/u;
// Control characters, line separators, text-direction overrides, lone surrogates, decoding failures.
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\u202A-\u202E\u2066-\u2069\uFFFD]/u;
// One code point, as char_length counts. A mark or a format character alone shows nothing useful.
const GLYPH = /^[^\p{Cc}\p{Cf}\p{Cs}\p{M}\p{White_Space}\p{Default_Ignorable_Code_Point}\u2800\uFFFD]$/u;

const codePoints = (s: string): number => [...s].length;

/** '' when there is nothing to see, null when it cannot be stored. */
function readText(raw: string): string | null {
  const trimmed = raw.trim();
  // Checked first so that a huge cell never reaches the slower steps.
  if (trimmed.length > 5 * MAX_CARD_TEXT_LENGTH) return null;
  // NFC, so that が typed as two characters equals the usual one.
  const text = trimmed.replace(LEADING_BLANK, '').replace(TRAILING_BLANK, '').normalize('NFC');
  return FORBIDDEN.test(text) || codePoints(text) > MAX_CARD_TEXT_LENGTH ? null : text;
}

type Bad = (field: string, code: string, value: unknown) => void;

function readName(raw: string, locale: NameLocale, bad: Bad): string | null {
  const text = readText(raw);
  if (text === null) bad(`names.${locale}`, 'INVALID_TEXT', raw);
  return text || null;
}

function readGlyph(raw: string, bad: Bad): string | null {
  const text = readText(raw);
  if (text === '') return null;
  if (text !== null && GLYPH.test(text)) return text;
  bad('plateGlyphOverride', 'INVALID_GLYPH', raw);
  return null;
}

/** Blank entries, and those that search cannot tell from an earlier one, are left out. */
function readAliases(raw: readonly string[], bad: Bad): string[] {
  const found = new Map<string, string>();
  for (const item of raw) {
    const text = readText(item);
    if (text === null) {
      bad('aliases', 'INVALID_TEXT', item);
      return [];
    }
    const key = normalizeText(text);
    if (key === '' || found.has(key)) continue;
    // Normalizing can turn one character into 18, and the database indexes at most about 2,700 bytes.
    if (found.size === MAX_ALIASES || codePoints(key) > 2 * MAX_CARD_TEXT_LENGTH) {
      bad('aliases', 'INVALID_TEXT', item);
      return [];
    }
    found.set(key, text);
  }
  return [...found.values()];
}

// ---------- one card ----------

function describe(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return shorten(value);
  try {
    return shorten(JSON.stringify(value) ?? typeof value);
  } catch {
    // JSON.parse accepts nesting so deep that writing it back overflows the stack.
    return typeof value;
  }
}

const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/**
 * Reads one card as sent by the admin page. The catalogue is not consulted: duplicates, the series of
 * the other rarity and OTHER_RARITY_EXISTS are the caller's to check.
 */
export function readCard(raw: Readonly<Record<string, unknown>>): { card: CardInput | null; errors: CardFieldError[] } {
  const errors: CardFieldError[] = [];
  const bad: Bad = (field, code, value) => errors.push({ field, code, value: describe(value) });

  function required<T>(field: string, code: string, read: (value: unknown) => T | null | undefined): T | null {
    const value = raw[field];
    const result = isBlank(value) ? null : read(value) ?? null;
    if (result === null) bad(field, isBlank(value) ? 'MISSING_VALUE' : code, value);
    return result;
  }
  const cardNumber = required('cardNumber', 'INVALID_CARD_NUMBER', (v) => (typeof v === 'string' ? readCardNumber(v) : null));
  const series = required('series', 'INVALID_SERIES', (v) => (typeof v === 'number' ? toSeries(v) : null));
  const rarity = required('rarity', 'INVALID_RARITY', (v) => RARITIES.find((r) => r === v));

  const names: CardInput['names'] = { 'zh-TW': null, ja: null, en: null };
  const before = errors.length;
  const given = raw.names;
  const byLocale = typeof given === 'object' && given !== null && !Array.isArray(given)
    ? given as Readonly<Record<string, unknown>>
    : null;
  for (const locale of LOCALES) {
    const value = byLocale ? byLocale[locale] : given ?? undefined;
    if (value === undefined) bad(`names.${locale}`, 'MISSING_VALUE', null);
    else if (byLocale && typeof value === 'string') names[locale] = readName(value, locale, bad);
    else if (value !== null) bad(`names.${locale}`, 'INVALID_VALUE', value);
  }
  if (errors.length === before && LOCALES.every((l) => names[l] === null)) bad('names.zh-TW', 'MISSING_NAME', null);

  let aliases: string[] = [];
  if (raw.aliases === undefined || raw.aliases === null) bad('aliases', 'MISSING_VALUE', null);
  else if (Array.isArray(raw.aliases) && raw.aliases.every((a) => typeof a === 'string')) aliases = readAliases(raw.aliases, bad);
  else bad('aliases', 'INVALID_VALUE', raw.aliases);

  let plateGlyphOverride: string | null = null;
  const glyph = raw.plateGlyphOverride;
  if (glyph === undefined) bad('plateGlyphOverride', 'MISSING_VALUE', null);
  else if (typeof glyph === 'string') plateGlyphOverride = readGlyph(glyph, bad);
  else if (glyph !== null) bad('plateGlyphOverride', 'INVALID_GLYPH', glyph);

  const otherRarities = required('otherRarities', 'INVALID_OTHER_RARITIES', (v) => OTHER_RARITIES.find((o) => o === v));

  if (errors.length > 0 || !cardNumber || !series || !rarity || !otherRarities) return { card: null, errors };
  return { card: { cardNumber, series, rarity, names, aliases, plateGlyphOverride, otherRarities }, errors };
}

const toSeries = (n: number): Series | null => (Number.isInteger(n) && n >= 2 && n <= 7 ? n as Series : null);

// ---------- CSV ----------

const CARD_COLUMNS = {
  cardNumber: ['card_number', '卡號', 'カード番号'],
  rarity: ['rarity', '稀有度', 'レアリティ'],
  series: ['series', '期別', '期'],
  'names.zh-TW': ['name_zh', '中文名', '繁中卡名'],
  'names.ja': ['name_ja', '日文名'],
  'names.en': ['name_en', '英文名'],
  aliases: ['aliases', '俗稱'],
  plateGlyphOverride: ['plate_glyph', '代表字'],
  otherRarities: ['other_rarities', '其他稀有度'],
} satisfies ColumnAliases<string>;

const OTHER_RARITY_WORDS: Readonly<Record<OtherRarities, readonly string[]>> = {
  none: ['none', '沒有', '没有', '無', 'なし'],
  exist: ['exist', '有', 'あり'],
  unknown: ['unknown', '不確定', '不明', '未知'],
};

function parseSeries(input: string): Series | null {
  const m = /^(?:第\s*(\d)\s*期|(\d)\s*期?)$/.exec(clean(input));
  return m ? toSeries(Number(m[1] ?? m[2])) : null;
}

function parseOtherRarities(input: string): OtherRarities | null {
  const s = clean(input).toLowerCase();
  return OTHER_RARITIES.find((o) => OTHER_RARITY_WORDS[o].includes(s)) ?? null;
}

export interface CardChange {
  line: number;
  cardId: string;
  cardNumber: string;
  rarity: Rarity;
  field: string;
  from: string | null;
  to: string | null;
}

export interface CardRowError {
  line: number;
  endLine: number;
  code: string;
  /** Named like the fields of readCard; null when the whole row is unreadable. */
  column: string | null;
  value: string | null;
}

export interface CardImportPlan {
  create: CardInput[];
  /** The complete new content. */
  update: { id: string; card: CardInput }[];
  /** Existing cards no row names, whose otherRarities becomes 'exist' because a row adds the other rarity. */
  markExist: string[];
  /** create + update + unchangedRows + failedRowCount. */
  totalRows: number;
  unchangedRows: number;
  failedRowCount: number;
  /** The first MAX_CARD_CHANGES, including those of markExist, by line. */
  changes: CardChange[];
  /**
   * Sets named in the file that end up with cards of several series. A few real ones do, such as BPT;
   * for the others it is a typing error that only the owner can see.
   */
  mixedSets: { setCode: string; series: Series[] }[];
  /** The first MAX_ROW_ERRORS. */
  rowErrors: CardRowError[];
  fileErrors: FileError[];
  ignoredColumns: string[];
}

/** One card of the catalogue as it stands after the rows read so far. */
interface Slot {
  before: ExistingCard | null;
  card: CardInput;
  /** The row that names this card. */
  line: number | null;
  /** The row that added its other rarity. */
  markedBy: number | null;
}

type CardRow = Partial<Pick<CardInput, 'series' | 'otherRarities'>> &
  Pick<CardInput, 'cardNumber' | 'rarity' | 'names' | 'aliases' | 'plateGlyphOverride'>;

/**
 * Rows are applied in file order, each checked against the catalogue plus the good rows above it, as if
 * they were entered one by one. A row with an error leaves no trace: it does not claim its card, says
 * nothing about the series of its set and does not count as another rarity.
 */
export function planCardImport(
  text: string,
  cards: readonly ExistingCard[],
): CardImportPlan {
  const table = openTable(text, CARD_COLUMNS, ['cardNumber', 'rarity']);
  const plan: CardImportPlan = {
    create: [],
    update: [],
    markExist: [],
    totalRows: 0,
    unchangedRows: 0,
    failedRowCount: 0,
    changes: [],
    mixedSets: [],
    rowErrors: [],
    fileErrors: table.fileErrors,
    ignoredColumns: table.ignoredColumns,
  };

  // How many cards of each series a set has.
  const setSeries = new Map<string, Map<Series, number>>();
  const count = (card: CardInput, by: 1 | -1): void => {
    const code = setCodeOf(card.cardNumber);
    const counts = setSeries.get(code) ?? new Map<Series, number>();
    const n = (counts.get(card.series) ?? 0) + by;
    if (n > 0) counts.set(card.series, n);
    else counts.delete(card.series);
    setSeries.set(code, counts);
  };
  const byNumber = new Map<string, Slot[]>();
  const addSlot = (slot: Slot): void => {
    const key = looseCardNumber(slot.card.cardNumber);
    const slots = byNumber.get(key);
    if (slots) slots.push(slot);
    else byNumber.set(key, [slot]);
  };
  for (const card of cards) {
    addSlot({ before: card, card, line: null, markedBy: null });
    count(card, 1);
  }
  const named: Slot[] = [];
  const marked: Slot[] = [];

  for (const record of table.records) {
    plan.totalRows++;
    // Without a usable header no row can be read; the file error accounts for all of them.
    if (plan.fileErrors.length > 0) {
      plan.failedRowCount++;
      continue;
    }
    let ok = true;
    const bad = (column: string | null, code: string, value: string | null): void => {
      ok = false;
      if (plan.rowErrors.length === MAX_ROW_ERRORS) return;
      plan.rowErrors.push({
        line: record.line, endLine: record.endLine, code, column, value: value === null ? null : shorten(value),
      });
    };
    for (const code of table.check(record)) bad(null, code, null);
    const row = ok ? readRow((column) => table.get(record, column), bad) : null;
    if (row) apply(row, record.line, bad);
    if (!ok) plan.failedRowCount++;
  }

  for (const { before, card, line } of named) {
    if (!before) {
      plan.create.push(card);
      continue;
    }
    const changes = diff(before, card, line!);
    if (changes.length === 0) plan.unchangedRows++;
    else plan.update.push({ id: before.id, card });
    plan.changes.push(...changes);
  }
  for (const { before, card, line, markedBy } of marked) {
    // Named by a later row, so already part of `update`.
    if (line !== null || !before) continue;
    plan.markExist.push(before.id);
    plan.changes.push(...diff(before, card, markedBy!));
  }
  plan.changes = plan.changes.sort((a, b) => a.line - b.line).slice(0, MAX_CARD_CHANGES);
  for (const setCode of new Set(named.map((s) => setCodeOf(s.card.cardNumber)))) {
    const series = [...setSeries.get(setCode)!.keys()].sort();
    if (series.length > 1) plan.mixedSets.push({ setCode, series });
  }
  return plan;

  function apply(row: CardRow, line: number, bad: (column: string, code: string, value: string | null) => void): void {
    const slots = byNumber.get(looseCardNumber(row.cardNumber)) ?? [];
    const same = slots.filter((s) => s.card.rarity === row.rarity);
    // Both spellings can be on file from before this check existed; then each row means its own.
    const target = same.find((s) => s.card.cardNumber === row.cardNumber) ?? same[0];
    if (target && target.line !== null) {
      bad('cardNumber', 'DUPLICATE_CARD', row.cardNumber);
      return;
    }

    let ok = true;
    const fail: typeof bad = (...args) => {
      ok = false;
      bad(...args);
    };
    const siblings = slots.filter((s) => s.card.rarity !== row.rarity);
    // Both rarities of a number come from the same product. A blank cell takes the series of the set
    // only while that is a single one.
    const twin = siblings[0]?.card.series;
    const inSet = [...setSeries.get(setCodeOf(row.cardNumber))?.keys() ?? []];
    const series = row.series ?? target?.card.series ?? twin ?? (inSet.length === 1 ? inSet[0] : undefined);
    if (series === undefined) fail('series', 'MISSING_VALUE', null);
    else if (row.series !== undefined && twin !== undefined && twin !== series) {
      fail('series', 'SERIES_CONFLICT', String(row.series));
    }
    if (siblings.length > 0 && row.otherRarities === 'none') {
      fail('otherRarities', 'OTHER_RARITY_EXISTS', row.otherRarities);
    }
    const old = target?.card;
    const names = { ...row.names };
    for (const locale of LOCALES) names[locale] ??= old?.names[locale] ?? null;
    if (!old && LOCALES.every((l) => names[l] === null)) fail('names.zh-TW', 'MISSING_NAME', null);
    if (!ok || series === undefined) return;

    const card: CardInput = {
      cardNumber: old?.cardNumber ?? row.cardNumber,
      series,
      rarity: row.rarity,
      names,
      aliases: row.aliases.length > 0 ? row.aliases : old?.aliases ?? [],
      plateGlyphOverride: row.plateGlyphOverride ?? old?.plateGlyphOverride ?? null,
      otherRarities: siblings.length > 0 ? 'exist' : row.otherRarities ?? old?.otherRarities ?? 'unknown',
    };
    if (old) count(old, -1);
    count(card, 1);
    if (target) {
      Object.assign(target, { card, line });
      named.push(target);
      return;
    }
    const added: Slot = { before: null, card, line, markedBy: null };
    addSlot(added);
    named.push(added);
    for (const s of siblings) {
      if (s.card.otherRarities === 'exist') continue;
      s.card = { ...s.card, otherRarities: 'exist' };
      s.markedBy = line;
      marked.push(s);
    }
  }
}

/** The cells of one row on their own; blank ones come back empty. Null when a required one is unusable. */
function readRow(
  get: (column: keyof typeof CARD_COLUMNS) => string,
  bad: (column: string, code: string, value: string) => void,
): CardRow | null {
  let ok = true;
  const fail = (column: string, code: string, value: unknown): void => {
    ok = false;
    bad(column, code, String(value));
  };
  function cell<T>(column: keyof typeof CARD_COLUMNS, code: string, read: (value: string) => T | null): T | null {
    const value = get(column);
    const result = value === '' ? null : read(value);
    if (value !== '' && result === null) fail(column, code, value);
    return result;
  }
  const cardNumber = cell('cardNumber', 'INVALID_CARD_NUMBER', readCardNumber);
  if (get('cardNumber') === '') fail('cardNumber', 'MISSING_VALUE', '');
  const rarity = cell('rarity', 'INVALID_RARITY', parseRarity);
  if (get('rarity') === '') fail('rarity', 'MISSING_VALUE', '');
  const series = cell('series', 'INVALID_SERIES', parseSeries);
  const names: CardInput['names'] = { 'zh-TW': null, ja: null, en: null };
  for (const locale of LOCALES) names[locale] = readName(get(`names.${locale}`), locale, fail);
  const aliases = readAliases(get('aliases').split(/[|｜]/), fail);
  const plateGlyphOverride = readGlyph(get('plateGlyphOverride'), fail);
  const otherRarities = cell('otherRarities', 'INVALID_OTHER_RARITIES', parseOtherRarities);
  if (!ok || !cardNumber || !rarity) return null;
  return {
    cardNumber, rarity, names, aliases, plateGlyphOverride,
    ...(series && { series }),
    ...(otherRarities && { otherRarities }),
  };
}

function diff(before: ExistingCard, after: CardInput, line: number): CardChange[] {
  const changes: CardChange[] = [];
  const add = (field: string, from: string | null, to: string | null): void => {
    changes.push({ line, cardId: before.id, cardNumber: before.cardNumber, rarity: before.rarity, field, from, to });
  };
  for (const l of LOCALES) if (before.names[l] !== after.names[l]) add(`names.${l}`, before.names[l], after.names[l]);
  // The order of nicknames means nothing.
  const sorted = (aliases: readonly string[]) => JSON.stringify([...aliases].sort());
  if (sorted(before.aliases) !== sorted(after.aliases)) {
    add('aliases', before.aliases.join('|') || null, after.aliases.join('|') || null);
  }
  if (before.series !== after.series) add('series', String(before.series), String(after.series));
  for (const field of ['plateGlyphOverride', 'otherRarities'] as const) {
    if (before[field] !== after[field]) add(field, before[field], after[field]);
  }
  return changes;
}
