import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildCatalogue, lookupPrints, parseCardNumber } from '../src/core/card-number.ts';
import {
  cardKey, MAX_CARD_CHANGES, planCardImport, readCard, setCodeOf, type CardInput, type ExistingCard,
} from '../src/core/import-cards.ts';
import { MAX_ROW_ERRORS } from '../src/core/import-csv.ts';
import { normalizeText } from '../src/core/normalize.ts';
import { createTestDatabase, TEST_DATABASE_URL } from './helpers/db.ts';

const body = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  cardNumber: 'DEMO6-JP040', series: 6, rarity: 'relief', names: { 'zh-TW': '示範龍', ja: null, en: null },
  aliases: [], plateGlyphOverride: null, otherRarities: 'unknown', ...over,
});
const errorsOf = (over: Record<string, unknown>) => readCard(body(over)).errors.map((e) => `${e.field}:${e.code}`);
const cardOf = (over: Record<string, unknown>): CardInput => {
  const { card, errors } = readCard(body(over));
  assert.deepEqual(errors, []);
  return card!;
};

describe('card numbers', () => {
  it('takes the set code', () => {
    assert.deepEqual(['TDGS-JP040', 'SM-51', '301-051'].map(setCodeOf), ['TDGS', 'SM', '301']);
  });
  it('treats a number with and without JP as one card, like lookupPrints', () => {
    assert.equal(cardKey('DEMO-JP040', 'relief'), cardKey('DEMO-040', 'relief'));
    assert.equal(cardKey('DEMO-JPY01', 'relief'), cardKey('DEMO-Y01', 'relief'));
    assert.notEqual(cardKey('DEMO-040', 'relief'), cardKey('DEMO-040', 'holographic'));
    assert.notEqual(cardKey('DEMO-040', 'relief'), cardKey('DEMO-40', 'relief'));
    assert.notEqual(cardKey('AJP-040', 'relief'), cardKey('A-040', 'relief'));
    const catalogue = buildCatalogue([
      { id: '1', game: 'yugioh', cardNumber: 'DEMO-JP040', rarity: 'relief', otherRarities: 'unknown' },
    ]);
    assert.equal(lookupPrints(catalogue, parseCardNumber('DEMO-040')!).length, 1);
  });
});

describe('readCard', () => {
  it('returns the stored form', () => {
    assert.deepEqual(cardOf({
      cardNumber: ' ｄｅｍｏ６－ｊｐ０４０ ', names: { 'zh-TW': ' 示範龍　', ja: '', en: 'Demo  Dragon' },
      aliases: ['龍', ' ', '龍 ', 'ﾄﾞﾗｺﾞﾝ', 'ドラゴン'], plateGlyphOverride: '𠮷',
    }), {
      cardNumber: 'DEMO6-JP040', series: 6, rarity: 'relief', names: { 'zh-TW': '示範龍', ja: null, en: 'Demo  Dragon' },
      aliases: ['龍', 'ﾄﾞﾗｺﾞﾝ'], plateGlyphOverride: '𠮷', otherRarities: 'unknown',
    });
    assert.equal(cardOf({ cardNumber: 'sm-51' }).cardNumber, 'SM-51');
  });

  it('names every missing field', () => {
    assert.deepEqual(readCard({}).errors.map((e) => `${e.field}:${e.code}`), [
      'cardNumber', 'series', 'rarity', 'names.zh-TW', 'names.ja', 'names.en', 'aliases', 'plateGlyphOverride', 'otherRarities',
    ].map((f) => `${f}:MISSING_VALUE`));
    assert.deepEqual(errorsOf({ names: { 'zh-TW': 'x', ja: null } }), ['names.en:MISSING_VALUE']);
  });

  it('refuses wrong types and values', () => {
    for (const value of [6, ['DEMO-040'], {}, 'DEMO-EN040', 'DEMO', 'PSA-10', '00JP835', 'DEMO-040 x', `DEMO-040${' '.repeat(50)}1`]) {
      assert.deepEqual(errorsOf({ cardNumber: value }), ['cardNumber:INVALID_CARD_NUMBER'], String(value));
    }
    for (const value of [1, 8, 6.5, '6', true, [6], NaN]) assert.deepEqual(errorsOf({ series: value }), ['series:INVALID_SERIES']);
    for (const value of ['Relief', 'toString', 1, ['relief']]) assert.deepEqual(errorsOf({ rarity: value }), ['rarity:INVALID_RARITY']);
    for (const value of ['有', 0, false, {}]) assert.deepEqual(errorsOf({ otherRarities: value }), ['otherRarities:INVALID_OTHER_RARITIES']);
    for (const value of ['x', [], 3]) {
      assert.deepEqual(errorsOf({ names: value }), ['zh-TW', 'ja', 'en'].map((l) => `names.${l}:INVALID_VALUE`));
    }
    assert.deepEqual(errorsOf({ names: { 'zh-TW': 'x', ja: 1, en: null } }), ['names.ja:INVALID_VALUE']);
    for (const value of ['a', [1], [null], {}]) assert.deepEqual(errorsOf({ aliases: value }), ['aliases:INVALID_VALUE']);
    assert.deepEqual(readCard(body({ series: { a: 'x'.repeat(500) } })).errors[0]!.value!.length, 200);
    const deep: unknown = JSON.parse(`${'['.repeat(100_000)}${']'.repeat(100_000)}`);
    for (const field of ['cardNumber', 'series', 'names', 'plateGlyphOverride', 'otherRarities']) {
      assert.ok(readCard(body({ [field]: deep })).errors.length > 0);
    }
  });

  it('needs one visible name', () => {
    assert.deepEqual(errorsOf({ names: { 'zh-TW': null, ja: ' 　', en: '\u200B\uFEFF' } }), ['names.zh-TW:MISSING_NAME']);
    assert.equal(cardOf({ names: { 'zh-TW': '\u200B\u3164示範', ja: null, en: null } }).names['zh-TW'], '示範');
  });

  it('refuses text that cannot be stored or shown', () => {
    for (const text of ['a\0b', 'a\nb', 'a\tb', 'a\u2028b', 'a\uD800b', '\uDC00', 'a\u202Eb', 'a\uFFFDb', '龍'.repeat(201), 'x'.repeat(100_000)]) {
      assert.deepEqual(errorsOf({ names: { 'zh-TW': text, ja: null, en: null } }), ['names.zh-TW:INVALID_TEXT']);
      assert.deepEqual(errorsOf({ aliases: ['ok', text] }), ['aliases:INVALID_TEXT']);
    }
    // 200 characters, not UTF-16 units.
    cardOf({ names: { 'zh-TW': '𠮷'.repeat(200), ja: null, en: null }, aliases: ['𠮷'.repeat(200)] });
  });

  it('limits nicknames after dropping repeats', () => {
    const many = Array.from({ length: 20 }, (_, i) => `n${i}`);
    assert.equal(cardOf({ aliases: [...many, 'N3', '', 'Ｎ４'] }).aliases.length, 20);
    assert.deepEqual(errorsOf({ aliases: [...many, 'n20'] }), ['aliases:INVALID_TEXT']);
    // One character that normalizes to 18.
    assert.deepEqual(errorsOf({ aliases: ['\uFDFA'.repeat(200)] }), ['aliases:INVALID_TEXT']);
    assert.deepEqual(cardOf({ aliases: ['\u00AD', '\u200B'] }).aliases, []);
  });

  it('accepts one visible character for the plate', () => {
    for (const [given, stored] of [['龍', '龍'], [' 龍 ', '龍'], ['か\u3099', 'が'], ['𠮷', '𠮷'], ['', null], ['　', null], ['\u200B', null]]) {
      assert.equal(cardOf({ plateGlyphOverride: given }).plateGlyphOverride, stored);
    }
    for (const bad of ['龍王', '\uD842', '\0', '\u0301', 'x\u0301\u0302', '☆\uFE0F', '\u2800', '👨‍👩‍👧', 3, ['龍']]) {
      assert.deepEqual(errorsOf({ plateGlyphOverride: bad }), ['plateGlyphOverride:INVALID_GLYPH']);
    }
  });
});

const existing = (id: string, over: Partial<ExistingCard> = {}): ExistingCard => ({
  id, ...cardOf({}), names: { 'zh-TW': '示範龍', ja: 'デモ竜', en: null }, aliases: ['a', 'b'], ...over,
});
const HEAD = 'card_number,rarity,series,name_zh,name_ja,name_en,aliases,plate_glyph,other_rarities';
const plan = (cards: readonly ExistingCard[], ...lines: string[]) => {
  const p = planCardImport([HEAD, ...lines].join('\n'), cards);
  assert.equal(p.create.length + p.update.length + p.unchangedRows + p.failedRowCount, p.totalRows);
  return p;
};
const codes = (p: ReturnType<typeof plan>) => p.rowErrors.map((e) => `${e.line}:${e.column}:${e.code}`);
const changes = (p: ReturnType<typeof plan>) => p.changes.map((c) => `${c.line}:${c.cardId}:${c.field}:${c.from}>${c.to}`);

describe('planCardImport', () => {
  it('reads a full new row', () => {
    const p = plan([], 'demo6－jp040,浮雕,第 6 期,示範龍,デモ竜,Demo,龍|ドラゴン｜龍,龍,沒有');
    assert.deepEqual(p.rowErrors, []);
    assert.deepEqual(p.create, [{
      cardNumber: 'DEMO6-JP040', series: 6, rarity: 'relief', names: { 'zh-TW': '示範龍', ja: 'デモ竜', en: 'Demo' },
      aliases: ['龍', 'ドラゴン'], plateGlyphOverride: '龍', otherRarities: 'none',
    }]);
  });

  it('reads every header and spelling', () => {
    const p = planCardImport('卡號,稀有度,期別,繁中卡名,日文名,英文名,俗稱,代表字,其他稀有度,備註\nA1-01,雷射,６,x,,,,,不確定,m', []);
    assert.deepEqual([p.fileErrors, p.rowErrors, p.ignoredColumns, p.create.length], [[], [], ['備註'], 1]);
    const q = planCardImport('カード番号,レアリティ,期,NAME_EN\nA1-01,レリーフ,第７期,x', []);
    assert.equal(q.create[0]?.series, 7);
    assert.deepEqual(codes(plan([], 'A1-01,relief,8,x,,,,,', 'A1-01,relief,第6,x,,,,,', 'A1-01,relief,6.0,x,,,,,', 'A1-01,relief,6,x,,,,,maybe')), [
      '2:series:INVALID_SERIES', '3:series:INVALID_SERIES', '4:series:INVALID_SERIES', '5:otherRarities:INVALID_OTHER_RARITIES',
    ]);
  });

  it('reports file and record problems', () => {
    const none: ExistingCard[] = [];
    assert.equal(planCardImport('', none).fileErrors[0]?.code, 'EMPTY_FILE');
    const p = planCardImport('series\n6\n7', none);
    assert.deepEqual(p.fileErrors.map((e) => `${e.code}:${e.column}`), ['MISSING_COLUMN:card_number', 'MISSING_COLUMN:rarity']);
    assert.deepEqual([p.totalRows, p.failedRowCount, p.rowErrors], [2, 2, []]);
    assert.deepEqual(codes(plan([], 'x', 'A1-01,relief,6,a\uFFFD,,,,,', ',,,,,,,,', ',,6,a,,,,,', 'A1-EN001,rare,6,a\u0007,,,,字字,')), [
      '2:null:COLUMN_COUNT_MISMATCH', '3:null:INVALID_ENCODING', '5:cardNumber:MISSING_VALUE', '5:rarity:MISSING_VALUE',
      '6:cardNumber:INVALID_CARD_NUMBER', '6:rarity:INVALID_RARITY', '6:names.zh-TW:INVALID_TEXT', '6:plateGlyphOverride:INVALID_GLYPH',
    ]);
  });

  it('changes only what a row fills in', () => {
    const card = existing('1', { plateGlyphOverride: '示' });
    const p = plan([card], 'DEMO6-JP040,relief,,,,Demo,,,');
    assert.deepEqual(p.update, [{ id: '1', card: { ...cardOf({}), names: { ...card.names, en: 'Demo' }, aliases: ['a', 'b'], plateGlyphOverride: '示' } }]);
    assert.deepEqual(changes(p), ['2:1:names.en:null>Demo']);
    assert.equal(plan([card], 'DEMO6-JP040,relief,,,,,,,').unchangedRows, 1);
    // Only separators is nothing filled in; another order of nicknames is no change.
    assert.equal(plan([card], 'DEMO6-JP040,relief,6,示範龍,,,|,,').unchangedRows, 1);
    assert.equal(plan([card], 'DEMO6-JP040,relief,,,,,b|a,,').unchangedRows, 1);
    assert.deepEqual(changes(plan([card], 'DEMO6-JP040,relief,,,,,c,龍,none')), [
      '2:1:aliases:a|b>c', '2:1:plateGlyphOverride:示>龍', '2:1:otherRarities:unknown>none',
    ]);
    // A nickname containing the separator is not the same as two nicknames.
    assert.equal(plan([existing('1', { aliases: ['a|b'] })], 'DEMO6-JP040,relief,,,,,a|b,,').update.length, 1);
  });

  it('takes a blank series from the card, its other rarity, or a set of one series', () => {
    const card = existing('1');
    assert.equal(plan([card], 'DEMO6-JP041,relief,,x,,,,,').create[0]?.series, 6);
    const p = plan([],
      'NEW-01,relief,,x,,,,,', // nothing to go by yet
      'NEW-01,relief,5,,,,,,', // no name: this row says nothing about the set
      'NEW-01,relief,6,x,,,,,',
      'NEW-02,relief,,x,,,,,',
      'NEW-03,relief,5,x,,,,,',
      'NEW-04,relief,,x,,,,,', // two series by now
      'NEW-03,holographic,,x,,,,,',
      'NEW-02,relief,,y,,,,,');
    assert.deepEqual(codes(p), [
      '2:series:MISSING_VALUE', '3:names.zh-TW:MISSING_NAME', '7:series:MISSING_VALUE', '9:cardNumber:DUPLICATE_CARD',
    ]);
    assert.deepEqual(p.create.map((c) => [c.cardNumber, c.series]), [['NEW-01', 6], ['NEW-02', 6], ['NEW-03', 5], ['NEW-03', 5]]);
    const both = [existing('1'), existing('2', { cardNumber: 'DEMO6-JP041', series: 5 })];
    assert.deepEqual(codes(plan(both, 'DEMO6-JP041,relief,,y,,,,,', 'DEMO6-JP042,relief,,y,,,,,')), ['3:series:MISSING_VALUE']);
  });

  it('allows several series in one set and says so', () => {
    const p = plan([existing('1')], 'DEMO6-JP041,relief,5,x,,,,,', 'NEW-01,relief,3,x,,,,,');
    assert.deepEqual([codes(p), p.mixedSets], [[], [{ setCode: 'DEMO6', series: [5, 6] }]]);
    // Not about sets the file does not touch, nor one that this file puts right.
    const both = [existing('1'), existing('2', { cardNumber: 'DEMO6-JP041', series: 5 })];
    assert.deepEqual(plan(both, 'NEW-01,relief,3,x,,,,,').mixedSets, []);
    const fixed = plan(both, 'DEMO6-JP041,relief,6,,,,,,');
    assert.deepEqual([changes(fixed), fixed.mixedSets], [['2:2:series:5>6'], []]);
    assert.equal(fixed.update[0]?.card.series, 6);
  });

  it('keeps both rarities of a number in one series', () => {
    const pair = [existing('1', { otherRarities: 'exist' }), existing('2', { rarity: 'holographic', otherRarities: 'exist' })];
    assert.deepEqual(codes(plan(pair, 'DEMO6-JP040,relief,5,,,,,,')), ['2:series:SERIES_CONFLICT']);
    assert.deepEqual(codes(plan([existing('1')], 'DEMO6-040,holographic,5,x,,,,,')), ['2:series:SERIES_CONFLICT']);
  });

  it('refuses the second row of a card, but not after a failed one', () => {
    const card = existing('1');
    assert.deepEqual(codes(plan([card], 'DEMO6-JP040,relief,,,,,,,', 'DEMO6-JP040,relief,,x,,,,,')), ['3:cardNumber:DUPLICATE_CARD']);
    assert.deepEqual(codes(plan([], 'A1-01,relief,6,x,,,,,', 'A1-JP01,relief,6,y,,,,,')), ['3:cardNumber:DUPLICATE_CARD']);
    const p = plan([], 'A1-01,relief,9,x,,,,,', 'A1-01,relief,6,x,,,,,');
    assert.deepEqual([codes(p), p.create.length], [['2:series:INVALID_SERIES'], 1]);
  });

  it('updates across spellings of the number and keeps the one on file', () => {
    for (const [stored, written] of [['DEMO6-JP040', 'DEMO6-040'], ['DEMO6-040', 'DEMO6-JP040']] as const) {
      const p = plan([existing('1', { cardNumber: stored })], `${written},relief,,,,Demo,,,`);
      assert.deepEqual(p.update.map((u) => u.card.cardNumber), [stored]);
      assert.equal(p.changes[0]?.cardNumber, stored);
    }
    const both = [existing('1'), existing('2', { cardNumber: 'DEMO6-040' })];
    assert.deepEqual(plan(both, 'DEMO6-040,relief,,,,x,,,', 'DEMO6-JP040,relief,,,,y,,,').update.map((u) => u.id), ['2', '1']);
  });

  describe('two rarities of one number', () => {
    const relief = existing('1', { otherRarities: 'none' });
    const other = (rest = ',,') => `DEMO6-JP040,holographic,,示範龍,,,${rest}`;

    it('marks the card on file', () => {
      const p = plan([relief], other());
      assert.equal(p.create[0]?.otherRarities, 'exist');
      assert.deepEqual([p.update, p.markExist], [[], ['1']]);
      assert.deepEqual(changes(p), ['2:1:otherRarities:none>exist']);
      assert.deepEqual(plan([{ ...relief, otherRarities: 'exist' }], other()).markExist, []);
      // Written without JP it is the same number.
      assert.deepEqual(plan([relief], 'DEMO6-040,holographic,,x,,,,,').markExist, ['1']);
    });

    it('puts it in update instead when a row names that card', () => {
      for (const rows of [['DEMO6-JP040,relief,,,,,,,', other()], [other(), 'DEMO6-JP040,relief,,,,,,,']]) {
        const p = plan([relief], ...rows);
        assert.deepEqual([p.markExist, p.unchangedRows, p.create.length], [[], 0, 1]);
        assert.deepEqual(p.update.map((u) => [u.id, u.card.otherRarities]), [['1', 'exist']]);
        assert.equal(p.changes.length, 1);
      }
    });

    it('marks both of two new rows', () => {
      const p = plan([], 'A1-01,relief,6,x,,,,,none', 'A1-01,holographic,,x,,,,,', 'A1-02,relief,,x,,,,,');
      assert.deepEqual(p.create.map((c) => c.otherRarities), ['exist', 'exist', 'unknown']);
      assert.deepEqual([p.markExist, p.changes], [[], []]);
    });

    it('refuses none, takes unknown as exist, and a refused row marks nothing', () => {
      const refused = plan([relief], other(',,none'));
      assert.deepEqual(codes(refused), ['2:otherRarities:OTHER_RARITY_EXISTS']);
      assert.deepEqual([refused.create, refused.markExist, refused.changes], [[], [], []]);
      assert.deepEqual(plan([relief], other(',,不確定')).create.map((c) => c.otherRarities), ['exist']);
      const pair = [{ ...relief, otherRarities: 'exist' as const }, existing('2', { rarity: 'holographic', otherRarities: 'exist' })];
      assert.deepEqual(codes(plan(pair, 'DEMO6-JP040,relief,,,,,,,none')), ['2:otherRarities:OTHER_RARITY_EXISTS']);
      assert.equal(plan(pair, 'DEMO6-JP040,relief,,,,,,,有').unchangedRows, 1);
    });
  });

  it('caps errors and changes but counts everything', () => {
    const bad = plan([], ...Array.from({ length: MAX_ROW_ERRORS + 5 }, () => '??,?,?,,,,,,'));
    assert.deepEqual([bad.rowErrors.length, bad.failedRowCount], [MAX_ROW_ERRORS, MAX_ROW_ERRORS + 5]);
    const numbers = Array.from({ length: MAX_CARD_CHANGES + 5 }, (_, i) => `S${i}-01`);
    const p = plan(numbers.map((cardNumber, i) => existing(String(i), { cardNumber })), ...numbers.map((n) => `${n},relief,,,,new,,,`));
    assert.deepEqual([p.changes.length, p.update.length], [MAX_CARD_CHANGES, MAX_CARD_CHANGES + 5]);
  });

  it('is unchanged when the result is imported again', () => {
    const lines = ['A1-01,relief,6,x,ガ,,p|q,字,', 'A1-JP01,holographic,,か\u3099,,,,,有', 'A2-Y01,relief,2,,,z,,,none'];
    const cards = plan([], ...lines).create.map((card, i) => ({ ...card, id: String(i) }));
    assert.equal(cards.length, 3);
    assert.equal(plan(cards, ...lines).unchangedRows, 3);
  });
});

// ---------- against the real constraints ----------

/** Mulberry32: failures must be repeatable. */
function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generator(seed: number) {
  const next = random(seed);
  const pick = <T>(list: ArrayLike<T>): T => list[Math.floor(next() * list.length)]!;
  const odd = [' ', '　', '\u00A0', '\u0085', '\u2003', '\u200B', '\u00AD', '\u3164', '\0', '\n', '\u0301', '\u3099', '\uD800',
    '\uDC00', '\uFE0F', '\uFDFA', '½', 'ß', 'ー', '-', '𠮷', '👨‍👩‍👧', '|', '｜', '"', ',', '\uFEFF', '\u180E', '\u2800', '¨'];
  const char = () => next() < 0.4 ? pick(odd)
    : next() < 0.5 ? pick('示範龍がﾄﾞabcXYZ019')
    : String.fromCodePoint(Math.floor(next() * (next() < 0.5 ? 0x110000 : 0x10000)));
  const text = (max: number) => Array.from({ length: Math.floor(next() * max) }, char).join('');
  const digits = (n: number) => Array.from({ length: n }, () => pick('0123456789')).join('');
  const number = () => Array.from({ length: 1 + Math.floor(next() * 6) }, () => pick('ABJPESN012')).join('')
    + pick(['-', '－', ' - ', '', 'ー', '-JP', '-ｊｐ', 'JP', ' JP ', '-EN', '-J', '-P', '-Y']) + digits(1 + Math.floor(next() * 3));
  return { next, pick, text, number };
}

describe('accepted cards fit the database', { skip: TEST_DATABASE_URL ? false : 'TEST_DATABASE_URL is not set' }, () => {
  it('stores whatever passes', async (t) => {
    const { next, pick, text, number } = generator(20261225);
    const fromJson: CardInput[] = [];
    for (let i = 0; i < 60_000; i++) {
      const { card } = readCard({
        cardNumber: number(), series: 6, rarity: pick(['relief', 'holographic']),
        names: { 'zh-TW': text(4), ja: text(4), en: next() < 0.02 ? text(250) : 'Demo' },
        aliases: Array.from({ length: Math.floor(next() * 4) }, () => text(next() < 0.05 ? 200 : 3)),
        plateGlyphOverride: next() < 0.5 ? text(3) : null,
        otherRarities: pick(['none', 'exist', 'unknown']),
      });
      if (card) fromJson.push(card);
    }
    // The longest index entries that are accepted, in characters that do not compress.
    for (let i = 0; i < 20; i++) {
      const alias = Array.from({ length: 200 }, () => String.fromCodePoint(0x20000 + Math.floor(next() * 40_000))).join('');
      fromJson.push(cardOf({ cardNumber: `LONG-${100 + i}`, aliases: [alias] }));
      fromJson.push(cardOf({ cardNumber: `LONG-${200 + i}`, aliases: ['㍿'.repeat(100)] }));
    }
    const quote = (s: string) => `"${s.replaceAll('"', '""')}"`;
    const rows = Array.from({ length: 40_000 }, () => [
      number(), pick(['浮雕', '雷射']), '6', text(3), text(3), 'Demo', text(6), next() < 0.3 ? text(3) : '', pick(['', '', '有', '沒有']),
    ].map(quote).join(','));
    const csv = plan([], ...rows);
    t.diagnostic(`${fromJson.length} cards from JSON, ${csv.create.length} from CSV`);
    assert.ok(fromJson.length > 3000 && csv.create.length > 3000);

    const db = await createTestDatabase();
    try {
      for (const cards of [fromJson, csv.create]) {
        // The endpoint refuses repeats from the catalogue; here they are dropped.
        const unique = [...new Map(cards.map((c) => [cardKey(c.cardNumber, c.rarity), c])).values()];
        buildCatalogue(unique.map((c, i) => ({ ...c, id: String(i), game: 'yugioh' })));
        await db.pool.query('TRUNCATE sets CASCADE');
        await db.pool.query(
          `INSERT INTO sets (game, code) SELECT DISTINCT 'yugioh', c FROM unnest($1::text[]) AS c`,
          [unique.map((c) => setCodeOf(c.cardNumber))],
        );
        const column = <T>(read: (c: CardInput) => T) => unique.map(read);
        const { rows: ids } = await db.pool.query<{ id: string; key: string }>(
          `INSERT INTO card_prints (set_id, game, card_number, rarity, era, other_rarities, plate_glyph)
           SELECT s.id, 'yugioh', n, r, 6, o, g
             FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[]) AS u(code, n, r, o, g) JOIN sets s USING (code)
           RETURNING id, card_number || rarity AS key`,
          [column((c) => setCodeOf(c.cardNumber)), column((c) => c.cardNumber), column((c) => c.rarity),
            column((c) => c.otherRarities), column((c) => c.plateGlyphOverride)],
        );
        assert.equal(ids.length, unique.length);
        const idOf = new Map(ids.map((r) => [r.key, r.id]));
        const names = unique.flatMap((c) => Object.entries(c.names)
          .filter(([, name]) => name !== null).map(([locale, name]) => ({ id: idOf.get(c.cardNumber + c.rarity)!, locale, name })));
        const stored = await db.pool.query<{ name: string }>(
          'INSERT INTO card_names SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[]) RETURNING name',
          [names.map((n) => n.id), names.map((n) => n.locale), names.map((n) => n.name)],
        );
        assert.deepEqual(stored.rows.map((r) => r.name), names.map((n) => n.name));
        const aliases = unique.flatMap((c) => c.aliases.map((alias) => ({ id: idOf.get(c.cardNumber + c.rarity)!, alias })));
        await db.pool.query(
          'INSERT INTO card_aliases (card_print_id, alias, alias_normalized) SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[])',
          [aliases.map((a) => a.id), aliases.map((a) => a.alias), aliases.map((a) => normalizeText(a.alias))],
        );
      }
    } finally {
      await db.drop();
    }
  });
});
