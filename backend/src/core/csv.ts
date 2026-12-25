import type { Rarity } from './types.ts';

// ---------- records ----------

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
export function* csvRecords(input: string): Generator<CsvRecord, void, undefined> {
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

// ---------- tables with a header ----------

/** Accepted headers of each column; the first one names the column in error messages. */
export type ColumnAliases<C extends string> = Readonly<Record<C, readonly string[]>>;

export type FileErrorCode = 'EMPTY_FILE' | 'INVALID_ENCODING' | 'MALFORMED_HEADER' | 'MISSING_COLUMN' | 'DUPLICATE_COLUMN';

export interface FileError {
  line: number;
  code: FileErrorCode;
  column: string | null;
}

export type RecordErrorCode = CsvSyntaxError | 'COLUMN_COUNT_MISMATCH' | 'INVALID_ENCODING';

/** A file full of bad rows must not turn into a huge response and database row. */
export const MAX_ROW_ERRORS = 1000;
const MAX_ERROR_VALUE_LENGTH = 200;

export const shorten = (value: string): string => value.slice(0, MAX_ERROR_VALUE_LENGTH);

export interface CsvTable<C extends string> {
  /** Capped at MAX_ROW_ERRORS, like ignoredColumns. When there are any, no row can be read. */
  fileErrors: FileError[];
  ignoredColumns: string[];
  /** Records after the header, blank ones excluded. One pass only. */
  records: Iterable<CsvRecord>;
  /** Problems that make the whole record unreadable. */
  check: (record: CsvRecord) => RecordErrorCode[];
  /** The trimmed cell; '' when the file does not have the column. */
  get: (record: CsvRecord, column: C) => string;
}

export function openTable<C extends string>(
  text: string,
  aliases: ColumnAliases<C>,
  required: readonly NoInfer<C>[],
  onBlank: (line: number) => void = () => {},
): CsvTable<C> {
  // Spreadsheets leave rows of empty cells (",,,,") after the data; those are blank lines too.
  function* filledRecords() {
    for (const r of csvRecords(text)) {
      if (!r.error && r.fields.every((f) => f.trim() === '')) onBlank(r.line);
      else yield r;
    }
  }
  const records = filledRecords();
  const header = records.next().value;
  const { positions, ignored, errors } = header
    ? readHeader(header, aliases, required)
    : { positions: new Map<C, number>(), ignored: [], errors: [{ line: 1, code: 'EMPTY_FILE' as const, column: null }] };
  const width = header?.fields.length ?? 0;
  return {
    fileErrors: errors.slice(0, MAX_ROW_ERRORS),
    ignoredColumns: ignored.slice(0, MAX_ROW_ERRORS),
    records,
    check(record) {
      const found: RecordErrorCode[] = [];
      if (record.error) found.push(record.error);
      else if (record.fields.length !== width) found.push('COLUMN_COUNT_MISMATCH');
      // Replacement characters mean the file was decoded with the wrong encoding.
      if (record.fields.some((f) => f.includes('\uFFFD'))) found.push('INVALID_ENCODING');
      return found;
    },
    get: (record, column) => record.fields[positions.get(column) ?? -1]?.trim() ?? '',
  };
}

function readHeader<C extends string>(record: CsvRecord, aliases: ColumnAliases<C>, required: readonly C[]): {
  positions: Map<C, number>;
  ignored: string[];
  errors: FileError[];
} {
  const columns = Object.keys(aliases) as C[];
  const positions = new Map<C, number>();
  const ignored: string[] = [];
  const errors: FileError[] = [];
  // A file in another encoding, such as Big5: reporting its columns as missing would mislead.
  if (record.fields.some((f) => f.includes('\uFFFD'))) {
    return { positions, ignored, errors: [{ line: record.line, code: 'INVALID_ENCODING', column: null }] };
  }
  if (record.error) errors.push({ line: record.line, code: 'MALFORMED_HEADER', column: null });
  record.fields.forEach((raw, i) => {
    const name = clean(raw).toLowerCase();
    const column = columns.find((c) => aliases[c].some((a) => a.toLowerCase() === name));
    if (!column) ignored.push(raw);
    else if (positions.has(column)) errors.push({ line: record.line, code: 'DUPLICATE_COLUMN', column: raw });
    else positions.set(column, i);
  });
  for (const c of required) {
    if (!positions.has(c)) errors.push({ line: record.line, code: 'MISSING_COLUMN', column: aliases[c][0] ?? c });
  }
  return { positions, ignored, errors };
}

// ---------- cells ----------

export const clean = (s: string): string => s.normalize('NFKC').trim();

export function parseRarity(input: string): Rarity | null {
  const s = clean(input).toLowerCase();
  if (['relief', 'レリーフ', '浮雕'].includes(s)) return 'relief';
  if (['holographic', 'ホログラフィックレア', 'ホログラフィック', '雷射'].includes(s)) return 'holographic';
  return null;
}
