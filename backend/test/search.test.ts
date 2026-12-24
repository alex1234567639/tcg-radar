import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSearchIndex, isLongEnoughToSuggest, searchCards, searchKey, withoutGrade } from '../src/core/search.ts';
import type { FieldMatch, SearchableCard } from '../src/core/search.ts';

const card = (id: string, cardNumber: string, extra: Partial<SearchableCard> = {}): SearchableCard => ({
  id, cardNumber, rarity: 'relief', names: {}, aliases: [], recentSaleCount: 0, ...extra,
});
// Fixture only: names and numbers are search inputs, not a statement about real cards.
const cards = [
  card('1', 'TDGS-JP040', {
    rarity: 'holographic', recentSaleCount: 5,
    names: { 'zh-TW': '星塵龍', ja: 'スターダスト・ドラゴン', en: 'Stardust Dragon' },
  }),
  card('2', 'TDGS-JP040', { recentSaleCount: 5, names: { 'zh-TW': '星塵龍', ja: 'スターダスト・ドラゴン', en: 'Stardust Dragon' } }),
  card('3', '306-057', {
    recentSaleCount: 1, names: { 'zh-TW': '混沌戰士 －開闢的使者－', ja: 'カオス・ソルジャー －開闢の使者－' }, aliases: ['開闢', '混沌'],
  }),
  card('4', 'CRV-JP015', { recentSaleCount: 9, names: { 'zh-TW': '電子龍', ja: 'サイバー・ドラゴン', en: 'Cyber Dragon' } }),
];
const index = buildSearchIndex(cards);
const ids = (q: string) => searchCards(index, q).map((h) => h.cardId);
const matches = (q: string, id: string): readonly FieldMatch[] => searchCards(index, q).find((h) => h.cardId === id)?.matches ?? [];
const underlined = (m: FieldMatch | undefined) => m?.ranges.map(([a, b]) => m.text.slice(a, b));

describe('searchKey', () => {
  const same: [string, string][] = [
    ['ｽﾀｰﾀﾞｽﾄ･ﾄﾞﾗｺﾞﾝ', 'スターダスト・ドラゴン'],
    ['すたーだすとどらごん', 'スターダスト・ドラゴン'],
    ['スタ\u30FCタ\u3099スト', 'スターダスト'],
    ['ｓｔａｒｄｕｓｔ　ＤＲＡＧＯＮ', 'Stardust Dragon'],
    ['tdgs jp040', 'TDGS-JP040'],
    ['TDGS−JP040', 'TDGS-JP040'],
    ['SMー51', 'SM-51'],
    ['a·b‧c•d', 'ABCD'],
    ['ヴ', 'ゔ'],
  ];
  for (const [a, b] of same) it(`${a} = ${b}`, () => assert.equal(searchKey(a), searchKey(b)));
  it('keeps the long-vowel mark of Japanese words', () => {
    assert.equal(searchKey('サイバー'), 'さいばー');
    assert.notEqual(searchKey('ビル'), searchKey('ビール'));
  });
});

describe('searchCards', () => {
  it('finds a card number with or without hyphen and JP', () => {
    for (const q of ['TDGS-JP040', 'tdgsjp040', 'TDGS-040', 'tdgs040', 'ＴＤＧＳ－ＪＰ０４０']) {
      assert.deepEqual(ids(q), ['2', '1'], q);
      assert.equal(matches(q, '1')[0]?.kind, 'exact', q);
    }
    assert.deepEqual(ids('306057'), ['3']);
    assert.deepEqual(ids('TDGS-EN040'), []);
    assert.deepEqual(ids('jp0'), ['4', '2', '1']); // substring of three numbers; 9 sales first
  });
  it('ranks exact number, exact name or nickname, prefix, then substring', () => {
    const ranked = buildSearchIndex([
      card('sub', 'A-001', { names: { en: 'Big AB-12' }, recentSaleCount: 99 }),
      card('pre', 'A-002', { names: { en: 'AB12 Dragon' }, recentSaleCount: 50 }),
      card('nick', 'A-003', { aliases: ['ab12'] }),
      card('num', 'AB-12'),
    ]);
    assert.deepEqual(searchCards(ranked, 'AB12').map((h) => h.cardId), ['num', 'nick', 'pre', 'sub']);
  });
  it('breaks ties by sales, card number, rarity, then numeric id, in any input order', () => {
    const tied = [
      card('10', 'B-001', { aliases: ['x'] }), card('9', 'B-001', { aliases: ['x'] }),
      card('8', 'B-001', { aliases: ['x'], rarity: 'holographic' }),
      card('7', 'A-001', { aliases: ['x'] }), card('6', 'C-001', { aliases: ['x'], recentSaleCount: 1 }),
    ];
    for (const list of [tied, [...tied].reverse()]) {
      assert.deepEqual(searchCards(buildSearchIndex(list), 'x').map((h) => h.cardId), ['6', '7', '9', '10', '8']);
    }
  });
  it('reports the nickname first and every other match with it', () => {
    const found = matches('開闢', '3');
    assert.deepEqual(found.map((m) => [m.field, m.locale, m.kind]), [
      ['alias', null, 'exact'], ['name', 'zh-TW', 'substring'], ['name', 'ja', 'substring'],
    ]);
    assert.equal(found[0]?.text, '開闢');
    assert.deepEqual(found[1]?.ranges, [[6, 8]]);
  });
  it('gives ranges in the original text', () => {
    assert.deepEqual(underlined(matches('すとどら', '1')[0]), ['スト・ドラ']);
    assert.deepEqual(underlined(matches('TDGS04', '1')[0]), ['TDGS', '04']);
    assert.deepEqual(underlined(matches('TDGSJP', '1')[0]), ['TDGS-JP']);
    const halfWidth = buildSearchIndex([card('1', 'A-001', { names: { ja: '𠮷ﾄﾞﾗｺﾞﾝ' } })]);
    assert.deepEqual(underlined(searchCards(halfWidth, 'ラゴ')[0]?.matches[0]), ['ﾗｺﾞ']);
  });
  it('matches nothing for empty input and treats symbols literally', () => {
    for (const q of ['', '  ', '-', '・', '.*', '%', '(']) assert.deepEqual(ids(q), [], q);
  });
});

it('isLongEnoughToSuggest', () => {
  assert.deepEqual(['星', 'ス', 'a', '7', 'ab', 'Ａ', '-', ''].map(isLongEnoughToSuggest),
    [true, true, false, false, true, false, false, false]);
});

it('withoutGrade', () => {
  assert.equal(withoutGrade('青眼白龍 PSA10'), '青眼白龍');
  assert.equal(withoutGrade('ＰＳＡ　８.５ 青眼  白龍'), '青眼 白龍');
  assert.equal(withoutGrade('星塵 ARS 10+'), '星塵');
  for (const q of ['青眼  白龍', 'PSA10', 'PSA105 x']) assert.equal(withoutGrade(q), null, q);
});
