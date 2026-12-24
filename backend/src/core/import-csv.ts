import { formatCardNumber, parseCardNumber } from './card-number.ts';
import { makeDate, toTokyoDate } from './dates.ts';
import { isValidGrade } from './grades.ts';
import type { Grade, GradingCompany, Platform, Rarity, TokyoDate } from './types.ts';

// The core is typechecked without DOM or Node types; both runtimes provide this global.
declare const URL: new (input: string) => {
  protocol: string;
  hostname: string;
  username: string;
  password: string;
};

// ---------- CSV ----------

export type CsvSyntaxError = 'UNTERMINATED_QUOTE' | 'STRAY_QUOTE';

export interface CsvRecord {
  /** Physical 1-based lines; a quoted field may span several. */
  line: number;
  endLine: number;
  fields: string[];
  error: CsvSyntaxError | null;
}

/** RFC 4180. Accepts CRLF, LF and CR line ends. Blank lines are returned as records with one empty field. */
export function parseCsv(input: string): CsvRecord[] {
  return [...csvRecords(input)];
}

/** parseCsv one record at a time, so that a file of millions of bad rows is never held as objects. */
function* csvRecords(input: string): Generator<CsvRecord, void, undefined> {
  const text = input.replace(/^\uFEFF/, '');
  let i = 0;
  let line = 1;

  const newlineLength = (at: number): number =>
    text[at] === '\r' ? (text[at + 1] === '\n' ? 2 : 1) : text[at] === '\n' ? 1 : 0;

  while (i < text.length) {
    const record: CsvRecord = { line, endLine: line, fields: [], error: null };
    for (;;) {
      // Fields are sliced out whole: appending a character at a time costs many times their size.
      let field = '';
      const quoted = text[i] === '"';
      if (quoted) {
        let start = ++i;
        for (;;) {
          if (i >= text.length) {
            record.error = 'UNTERMINATED_QUOTE';
            break;
          }
          if (text[i] === '"') {
            if (text[i + 1] !== '"') break;
            field += text.slice(start, i + 1);
            i += 2;
            start = i;
            continue;
          }
          const nl = newlineLength(i);
          if (nl > 0) line++;
          i += nl || 1;
        }
        field += text.slice(start, i);
        if (i < text.length) i++;
      }
      // Unquoted text, or characters wrongly following a closing quote.
      const start = i;
      while (i < text.length && text[i] !== ',' && newlineLength(i) === 0) {
        if (text[i] === '"' || quoted) record.error ??= 'STRAY_QUOTE';
        i++;
      }
      field += text.slice(start, i);
      record.fields.push(field);
      if (text[i] !== ',') break;
      i++;
    }
    record.endLine = line;
    const nl = newlineLength(i);
    if (nl > 0) line++;
    i += nl;
    yield record;
  }
}

// ---------- sales import ----------

const COLUMN_ALIASES = {
  soldOn: ['sold_on', '成交日', '落札日'],
  price: ['price_jpy', '價格', '価格'],
  platform: ['platform', '平台', 'プラットフォーム'],
  listingId: ['listing_id', '商品編號', '商品ID'],
  url: ['url', '連結', 'リンク'],
  title: ['title', '標題', 'タイトル'],
  cardNumber: ['card_number', '卡號', 'カード番号'],
  rarity: ['rarity', '稀有度', 'レアリティ'],
  gradingCompany: ['grading_company', '鑑定公司', '鑑定会社'],
  grade: ['grade', '分數', 'グレード'],
} as const;

export type ImportColumn = keyof typeof COLUMN_ALIASES;
const COLUMNS = Object.keys(COLUMN_ALIASES) as ImportColumn[];
const REQUIRED: readonly ImportColumn[] = ['soldOn', 'price', 'platform', 'listingId', 'url'];

export type FileErrorCode = 'EMPTY_FILE' | 'MALFORMED_HEADER' | 'MISSING_COLUMN' | 'DUPLICATE_COLUMN';
export type RowErrorCode =
  | CsvSyntaxError
  | 'COLUMN_COUNT_MISMATCH'
  | 'INVALID_ENCODING'
  | 'MISSING_VALUE'
  | 'INVALID_DATE'
  | 'FUTURE_DATE'
  | 'INVALID_PRICE'
  | 'UNKNOWN_PLATFORM'
  | 'INVALID_LISTING_ID'
  | 'INVALID_URL'
  | 'MISSING_CARD_INFO'
  | 'INVALID_CARD_NUMBER'
  | 'INVALID_RARITY'
  | 'INVALID_GRADING_COMPANY'
  | 'INVALID_GRADE'
  | 'DUPLICATE_LISTING';

export interface FileError {
  line: number;
  code: FileErrorCode;
  column: string | null;
}

export interface RowError {
  line: number;
  endLine: number;
  code: RowErrorCode;
  column: ImportColumn | null;
  value: string | null;
}

/** Card fields are all set when the row gave them; otherwise `title` is set and must go through parseTitle. */
export interface ImportRow {
  line: number;
  soldOn: TokyoDate;
  priceJpy: number;
  platform: Platform;
  listingId: string;
  url: string;
  title: string | null;
  card: { cardNumber: string; rarity: Rarity; gradingCompany: GradingCompany; grade: Grade } | null;
  isDemo: boolean;
}

export interface ImportOptions {
  now: Date;
  /** Applies to the whole file, so it is always a deliberate choice by the caller. */
  isDemo: boolean;
  knownPlatforms: Iterable<Platform>;
}

/** A file full of bad rows must not turn into a huge response and database row. */
export const MAX_ROW_ERRORS = 1000;
const MAX_ERROR_VALUE_LENGTH = 200;

export interface ImportResult {
  rows: ImportRow[];
  /** The first MAX_ROW_ERRORS only; failedRowCount counts every failed row. File errors and ignored columns are capped alike. */
  rowErrors: RowError[];
  fileErrors: FileError[];
  /** Records after the header, blank ones excluded: always rows.length + failedRowCount. */
  totalRows: number;
  failedRowCount: number;
  blankLines: number[];
  ignoredColumns: string[];
}

const MAX_PRICE = 2_147_483_647; // PostgreSQL integer
const EARLIEST = '1999-01-01';

const clean = (s: string): string => s.normalize('NFKC').trim();

export function parseImportDate(input: string): TokyoDate | null {
  const s = clean(input);
  const m = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.exec(s);
  if (m) return makeDate(Number(m[1]), Number(m[3]), Number(m[4]));
  const k = /^(\d{4})年\s?(\d{1,2})月\s?(\d{1,2})日$/.exec(s);
  return k ? makeDate(Number(k[1]), Number(k[2]), Number(k[3])) : null;
}

export function parseImportPrice(input: string): number | null {
  // Japanese fonts and encodings show the yen sign as a backslash.
  const m = /^[¥\\]?\s*(\d{1,3}(?:,\d{3})+|\d+)\s*(?:円|JPY)?$/i.exec(clean(input));
  if (!m) return null;
  const price = Number((m[1] ?? '').replaceAll(',', ''));
  return price > 0 && price <= MAX_PRICE ? price : null;
}

export function isHttpUrl(input: string): boolean {
  if (/[\s\\\u0000-\u001F]/.test(input) || !/^https?:\/\//i.test(input)) return false;
  try {
    const u = new URL(input);
    return /^https?:$/.test(u.protocol) && u.hostname !== '' && u.username === '' && u.password === '';
  } catch {
    return false;
  }
}

function parseRarity(input: string): Rarity | null {
  const s = clean(input).toLowerCase();
  if (['relief', 'レリーフ', '浮雕'].includes(s)) return 'relief';
  if (['holographic', 'ホログラフィックレア', 'ホログラフィック', '雷射'].includes(s)) return 'holographic';
  return null;
}

function readHeader(record: CsvRecord): {
  positions: Map<ImportColumn, number>;
  ignored: string[];
  errors: FileError[];
} {
  const positions = new Map<ImportColumn, number>();
  const ignored: string[] = [];
  const errors: FileError[] = [];
  if (record.error) errors.push({ line: record.line, code: 'MALFORMED_HEADER', column: null });
  record.fields.forEach((raw, i) => {
    const name = clean(raw).toLowerCase();
    const column = COLUMNS.find((c) => COLUMN_ALIASES[c].some((a) => a.toLowerCase() === name));
    if (!column) ignored.push(raw);
    else if (positions.has(column)) errors.push({ line: record.line, code: 'DUPLICATE_COLUMN', column: raw });
    else positions.set(column, i);
  });
  for (const c of REQUIRED) {
    if (!positions.has(c)) errors.push({ line: record.line, code: 'MISSING_COLUMN', column: COLUMN_ALIASES[c][0] });
  }
  return { positions, ignored, errors };
}

export function importSalesCsv(text: string, options: ImportOptions): ImportResult {
  const result: ImportResult = {
    rows: [],
    rowErrors: [],
    fileErrors: [],
    totalRows: 0,
    failedRowCount: 0,
    blankLines: [],
    ignoredColumns: [],
  };
  const today = toTokyoDate(options.now);
  const platforms = new Set(options.knownPlatforms);

  // Spreadsheets leave rows of empty cells (",,,,") after the data; those are blank lines too.
  function* filledRecords() {
    for (const r of csvRecords(text)) {
      if (!r.error && r.fields.every((f) => f.trim() === '')) result.blankLines.push(r.line);
      else yield r;
    }
  }
  const records = filledRecords();
  const header = records.next().value;
  if (!header) {
    result.fileErrors.push({ line: 1, code: 'EMPTY_FILE', column: null });
    return result;
  }
  const { positions, ignored, errors } = readHeader(header);
  result.ignoredColumns = ignored.slice(0, MAX_ROW_ERRORS);

  const seen = new Set<string>();
  for (const record of records) {
    result.totalRows++;
    // Without a usable header no row can be read; the file error accounts for all of them.
    if (errors.length > 0) {
      result.failedRowCount++;
      continue;
    }
    const found: RowError[] = [];
    const row = readRow(record, found);
    if (row) {
      const key = JSON.stringify([row.platform, row.listingId]);
      if (seen.has(key)) {
        fail(found, record, 'DUPLICATE_LISTING', 'listingId', row.listingId);
      } else {
        seen.add(key);
        result.rows.push(row);
        continue;
      }
    }
    result.failedRowCount++;
    result.rowErrors.push(...found.slice(0, MAX_ROW_ERRORS - result.rowErrors.length));
  }
  result.fileErrors = errors.slice(0, MAX_ROW_ERRORS);
  return result;

  function fail(
    into: RowError[],
    record: CsvRecord,
    code: RowErrorCode,
    column: ImportColumn | null = null,
    value: string | null = null,
  ): void {
    into.push({ line: record.line, endLine: record.endLine, code, column, value: value?.slice(0, MAX_ERROR_VALUE_LENGTH) ?? null });
  }

  function readRow(record: CsvRecord, found: RowError[]): ImportRow | null {
    const bad = (code: RowErrorCode, column: ImportColumn, value: string) => fail(found, record, code, column, value);
    if (record.error) fail(found, record, record.error);
    else if (record.fields.length !== header!.fields.length) fail(found, record, 'COLUMN_COUNT_MISMATCH');
    // Replacement characters mean the file was decoded with the wrong encoding.
    if (record.fields.some((f) => f.includes('\uFFFD'))) fail(found, record, 'INVALID_ENCODING');
    if (found.length > 0) return null;

    const get = (c: ImportColumn): string => record.fields[positions.get(c) ?? -1]?.trim() ?? '';
    for (const c of REQUIRED) if (get(c) === '') bad('MISSING_VALUE', c, '');

    const soldOn = parseImportDate(get('soldOn'));
    if (get('soldOn') !== '') {
      if (!soldOn || soldOn < EARLIEST) bad('INVALID_DATE', 'soldOn', get('soldOn'));
      else if (soldOn > today) bad('FUTURE_DATE', 'soldOn', get('soldOn'));
    }
    const priceJpy = parseImportPrice(get('price'));
    if (get('price') !== '' && priceJpy === null) bad('INVALID_PRICE', 'price', get('price'));

    const platform = clean(get('platform')).toLowerCase();
    if (platform !== '' && !platforms.has(platform)) bad('UNKNOWN_PLATFORM', 'platform', get('platform'));

    const listingId = clean(get('listingId'));
    // Spreadsheets rewrite long numeric ids as 1.23E+11, which loses digits.
    if (/\s/.test(listingId) || /^\d(?:\.\d+)?E\+\d+$/i.test(listingId)) {
      bad('INVALID_LISTING_ID', 'listingId', get('listingId'));
    }
    const url = get('url');
    if (url !== '' && !isHttpUrl(url)) bad('INVALID_URL', 'url', url);

    const card = readCard(get, bad);
    const title = get('title') || null;
    if (card === 'absent' && !title) fail(found, record, 'MISSING_CARD_INFO');

    if (found.length > 0 || soldOn === null || priceJpy === null || card === 'invalid') return null;
    return {
      line: record.line,
      soldOn,
      priceJpy,
      platform,
      listingId,
      url,
      title,
      card: card === 'absent' ? null : card,
      isDemo: options.isDemo,
    };
  }

  function readCard(
    get: (c: ImportColumn) => string,
    bad: (code: RowErrorCode, column: ImportColumn, value: string) => void,
  ): NonNullable<ImportRow['card']> | 'absent' | 'invalid' {
    const columns = ['cardNumber', 'rarity', 'gradingCompany', 'grade'] as const;
    const missing = columns.filter((c) => get(c) === '');
    if (missing.length === columns.length) return 'absent';
    // A half-filled card is an error even with a title: guessing which source to trust is not ours to do.
    for (const c of missing) bad('MISSING_VALUE', c, '');

    const number = parseCardNumber(get('cardNumber'));
    if (get('cardNumber') !== '' && (!number || (number.region !== '' && number.region !== 'JP'))) {
      bad('INVALID_CARD_NUMBER', 'cardNumber', get('cardNumber'));
    }
    const rarity = parseRarity(get('rarity'));
    if (get('rarity') !== '' && !rarity) bad('INVALID_RARITY', 'rarity', get('rarity'));

    const name = clean(get('gradingCompany')).toUpperCase();
    const company: GradingCompany | null = name === 'PSA' || name === 'ARS' ? name : null;
    if (name !== '' && !company) bad('INVALID_GRADING_COMPANY', 'gradingCompany', get('gradingCompany'));

    const grade = clean(get('grade'));
    const gradeOk = company !== null && isValidGrade(company, grade);
    if (grade !== '' && company && !gradeOk) bad('INVALID_GRADE', 'grade', get('grade'));

    if (!number || !rarity || !company || !gradeOk) return 'invalid';
    return { cardNumber: formatCardNumber(number), rarity, gradingCompany: company, grade };
  }
}
