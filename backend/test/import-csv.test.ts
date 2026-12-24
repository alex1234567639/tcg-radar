import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  importSalesCsv, isHttpUrl, MAX_ROW_ERRORS, parseCsv, parseImportDate, parseImportPrice,
} from '../src/core/import-csv.ts';

const options = { now: new Date('2026-03-31T03:00:00Z'), isDemo: true, knownPlatforms: ['demo_market'] };
const HEAD = 'sold_on,price_jpy,platform,listing_id,url,title,card_number,rarity,grading_company,grade';
const good = (id = 'a1') => `2026-01-05,"¥123,000",demo_market,${id},https://example.com/${id},PSA10 SM-51,,,,`;
const run = (...lines: string[]) => {
  const r = importSalesCsv([HEAD, ...lines].join('\r\n'), options);
  assert.equal(r.rows.length + r.failedRowCount, r.totalRows);
  return r;
};
const codes = (...lines: string[]) => run(...lines).rowErrors.map((e) => `${e.line}:${e.code}`);

describe('parseCsv', () => {
  const fields = (s: string) => parseCsv(s).map((r) => r.fields);
  it('handles quotes, commas, newlines and line ends', () => {
    assert.deepEqual(fields('\uFEFFa,"b,1","c""d"\r\n"x\r\ny",,""\nq\rz'), [['a', 'b,1', 'c"d'], ['x\r\ny', '', ''], ['q'], ['z']]);
  });
  it('tracks physical lines', () => {
    assert.deepEqual(parseCsv('a\n"b\nc"\nd\n').map((r) => [r.line, r.endLine]), [[1, 1], [2, 3], [4, 4]]);
  });
  it('keeps a trailing empty field and an empty quoted one', () => {
    assert.deepEqual(fields('a,\n""'), [['a', ''], ['']]);
    assert.deepEqual(fields(''), []);
  });
  it('reports malformed quotes', () => {
    assert.deepEqual(parseCsv('"a"b,c\na"b\n"open\nx').map((r) => r.error), ['STRAY_QUOTE', 'STRAY_QUOTE', 'UNTERMINATED_QUOTE']);
    assert.equal(parseCsv('""x')[0]?.error, 'STRAY_QUOTE');
  });
});

describe('values', () => {
  it('reads dates', () => {
    for (const s of ['2026-01-05', '2026/1/5', '2026年1月5日', '２０２６年１月５日', ' 2026/01/05 ']) {
      assert.equal(parseImportDate(s), '2026-01-05', s);
    }
    for (const s of ['2026-02-30', '2026-1/5', '05/01/2026', '26/1/5', '2026-01-05 10:00', '']) {
      assert.equal(parseImportDate(s), null, s);
    }
  });
  it('reads prices', () => {
    for (const s of ['¥123,000', '￥123,000', '123,000円', '１２３，０００円', '123000', '\\123,000', '123000 JPY']) {
      assert.equal(parseImportPrice(s), 123000, s);
    }
    for (const s of ['0', '-5', '12,00', '1,2345', '12万', '123.5', '$100', '100〜200', '', '2147483648']) {
      assert.equal(parseImportPrice(s), null, s);
    }
  });
  it('accepts only http and https links', () => {
    for (const s of ['https://example.com/a?b=1', 'http://example.com']) assert.ok(isHttpUrl(s), s);
    for (const s of ['javascript:alert(1)', 'ftp://example.com', 'example.com', 'https://', 'https://u:p@example.com', 'https://a b.com', 'data:text/html,x', 'https:example.com']) {
      assert.ok(!isHttpUrl(s), s);
    }
  });
});

describe('importSalesCsv', () => {
  it('returns title rows and structured rows', () => {
    const r = run(good(), '2026/1/6,"123,000円",DEMO_MARKET,b2,https://example.com/b2,,ｔａｅｖ−JP006,ホログラフィックレア,ars,10＋');
    assert.deepEqual(r.rowErrors, []);
    assert.deepEqual(r.rows[0], {
      line: 2, soldOn: '2026-01-05', priceJpy: 123000, platform: 'demo_market', listingId: 'a1',
      url: 'https://example.com/a1', title: 'PSA10 SM-51', card: null, isDemo: true,
    });
    assert.deepEqual(r.rows[1]?.card, { cardNumber: 'TAEV-JP006', rarity: 'holographic', gradingCompany: 'ARS', grade: '10+' });
    assert.equal(r.rows[1]?.platform, 'demo_market');
  });

  it('collects every error in a row', () => {
    assert.deepEqual(codes('2026-02-30,abc,nowhere,1.23E+11,ftp://x,,,,,'), [
      '2:INVALID_DATE', '2:INVALID_PRICE', '2:UNKNOWN_PLATFORM', '2:INVALID_LISTING_ID', '2:INVALID_URL', '2:MISSING_CARD_INFO',
    ]);
    assert.deepEqual(codes(',,,,,t,,,,'), Array(5).fill('2:MISSING_VALUE'));
  });

  it('checks the card columns', () => {
    const row = (card: string) => `2026-01-05,1,demo_market,a,https://example.com,t,${card}`;
    assert.deepEqual(codes(row('SM-51,relief,PSA,')), ['2:MISSING_VALUE']);
    assert.deepEqual(codes(row('SM-51,relief,PSA,10+')), ['2:INVALID_GRADE']);
    assert.deepEqual(codes(row('??,ultra,BGS,10')), ['2:INVALID_CARD_NUMBER', '2:INVALID_RARITY', '2:INVALID_GRADING_COMPANY']);
    assert.deepEqual(codes(row('TAEV-EN006,relief,PSA,10')), ['2:INVALID_CARD_NUMBER']);
  });

  it('uses the Tokyo date to spot future sales', () => {
    const row = '2026-04-01,1,demo_market,a,https://example.com,t,,,,';
    assert.deepEqual(codes(row), ['2:FUTURE_DATE']);
    const later = importSalesCsv(`${HEAD}\n${row}`, { ...options, now: new Date('2026-03-31T15:00:00Z') });
    assert.equal(later.rows.length, 1);
  });

  it('reports duplicates, wrong widths, bad encoding and blank lines', () => {
    const r = run(good(), good(), '', 'a,b', good('x\uFFFD'), good('z'));
    assert.deepEqual(r.rowErrors.map((e) => `${e.line}:${e.code}`), ['3:DUPLICATE_LISTING', '5:COLUMN_COUNT_MISMATCH', '6:INVALID_ENCODING']);
    assert.deepEqual(r.blankLines, [4]);
    assert.deepEqual([r.totalRows, r.rows.length], [5, 2]);
  });

  it('does not let an invalid row block a later valid one', () => {
    const r = run('bad,1,demo_market,a1,https://example.com,t,,,,', good());
    assert.equal(r.rows.length, 1);
  });

  it('reports the lines swallowed by an unterminated quote', () => {
    const r = run(good(), '2026-01-05,"1,demo_market', good('c'));
    assert.deepEqual(r.rowErrors.map((e) => [e.line, e.endLine]), [[3, 4]]);
    // The quote inside line 4 closes the field, so the error is a stray quote.
    assert.equal(r.rowErrors[0]?.code, 'STRAY_QUOTE');
  });

  it('reports header problems and still accounts for the rows', () => {
    assert.equal(importSalesCsv('', options).fileErrors[0]?.code, 'EMPTY_FILE');
    const r = importSalesCsv('price_jpy,price_jpy,memo\n1,2,3\n4,5,6', options);
    assert.deepEqual(r.fileErrors.map((e) => `${e.code}:${e.column}`), [
      'DUPLICATE_COLUMN:price_jpy', 'MISSING_COLUMN:sold_on', 'MISSING_COLUMN:platform', 'MISSING_COLUMN:listing_id', 'MISSING_COLUMN:url',
    ]);
    assert.deepEqual([r.totalRows, r.failedRowCount, r.ignoredColumns], [2, 2, ['memo']]);
  });

  it('reads Chinese and Japanese headers', () => {
    const r = importSalesCsv('落札日,価格,プラットフォーム,商品ID,URL,タイトル\n2026年1月5日,1円,demo_market,a,https://example.com,t', options);
    assert.deepEqual([r.fileErrors, r.rows.length], [[], 1]);
  });
});

describe('spreadsheet leftovers and large files', () => {
  it('treats rows with only empty cells as blank lines', () => {
    const r = run(good(), ',,,,,,,,,', ',,,,,', ' , \t,　', '"",""', good('a2'), ',,,,,,,,,');
    assert.deepEqual([r.totalRows, r.rows.length, r.failedRowCount], [2, 2, 0]);
    assert.deepEqual(r.rowErrors, []);
    assert.deepEqual(r.blankLines, [3, 4, 5, 6, 8]);
    const onlyBlank = importSalesCsv(',,,\n , \n', options);
    assert.equal(onlyBlank.fileErrors[0]?.code, 'EMPTY_FILE');
  });

  it('keeps the first row errors only, but counts every failed row', () => {
    const r = run(...Array.from({ length: MAX_ROW_ERRORS + 10 }, () => 'x'));
    assert.equal(MAX_ROW_ERRORS, 1000);
    assert.deepEqual([r.totalRows, r.failedRowCount], [1010, 1010]);
    assert.equal(r.rowErrors.length, 1000);
    assert.equal(r.rowErrors.at(-1)!.line, 1001);
  });

  it('shortens long values and caps what a broken header can report', () => {
    const long = run(`2026-01-05,${'9'.repeat(5000)}x,demo_market,a1,https://example.com/1,t,,,,`);
    assert.equal(long.rowErrors[0]!.value!.length, 200);
    const header = importSalesCsv(`${'url,memo,'.repeat(5000)}url\n1\n2`, options);
    assert.equal(header.fileErrors.length, MAX_ROW_ERRORS);
    assert.equal(header.ignoredColumns.length, MAX_ROW_ERRORS);
    assert.deepEqual([header.totalRows, header.failedRowCount], [2, 2]);
  });
});
