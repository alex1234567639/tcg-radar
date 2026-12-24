import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatGradeToken, GRADE_BUTTONS, gradeColumns, parseGradeToken, parseListQuery, serializeListQuery,
} from '../src/core/list-query.ts';
import type { ListQuery } from '../src/core/list-query.ts';

const empty: ListQuery = {
  q: '', series: [], rarity: [], company: null, grades: [], minJpy: null, maxJpy: null, sort: 'recent', page: 1,
};
const parse = (s: string) => parseListQuery(s).query;
const drops = (s: string) => parseListQuery(s).dropped.map((d) => [d.param, d.value, d.reason]);
const tokens = (q: ListQuery) => gradeColumns(q).map(formatGradeToken);

describe('parseListQuery', () => {
  it('reads the example in DESIGN.md', () => {
    const { query, dropped } = parseListQuery(
      '?q=星塵&series=5,6&rarity=relief&company=PSA&grade=PSA-10,ARS-10plus&min=40000&max=&sort=recent&page=2');
    assert.deepEqual(query, {
      q: '星塵', series: [5, 6], rarity: ['relief'], company: 'PSA', grades: [{ company: 'PSA', grade: '10' }],
      minJpy: 40000, maxJpy: null, sort: 'recent', page: 2,
    });
    // The same document says that choosing one company clears the grades of the other.
    assert.deepEqual(dropped, [{ param: 'grade', value: 'ARS-10plus', reason: 'OTHER_COMPANY' }]);
    assert.equal(serializeListQuery(query),
      'q=%E6%98%9F%E5%A1%B5&series=5,6&rarity=relief&company=PSA&grade=PSA-10&min=40000&page=2');
  });
  it('defaults everything', () => {
    for (const s of ['', '?', '?&&', '?q=&max=', '?utm_source=x&__proto__=1']) {
      assert.deepEqual(parseListQuery(s), { query: empty, dropped: [] }, s);
    }
  });
  it('sorts and dedupes', () => {
    const q = parse('series=7,2,7&rarity=holographic,relief&grade=ARS-10,PSA-8.5,ARS-10plus,PSA-10,PSA-10');
    assert.deepEqual(q.series, [2, 7]);
    assert.deepEqual(q.rarity, ['relief', 'holographic']);
    assert.deepEqual(q.grades.map(formatGradeToken), ['PSA-10', 'PSA-8.5', 'ARS-10plus', 'ARS-10']);
  });
  it('drops and reports invalid values, keeping the rest', () => {
    assert.deepEqual(drops('series=1,5,x&rarity=ultra&company=BGS&sort=name&page=0&min=-1&max=1e5'), [
      ['series', '1', 'INVALID_VALUE'], ['series', 'x', 'INVALID_VALUE'], ['rarity', 'ultra', 'INVALID_VALUE'],
      ['company', 'BGS', 'INVALID_VALUE'], ['min', '-1', 'INVALID_VALUE'], ['max', '1e5', 'INVALID_VALUE'],
      ['sort', 'name', 'INVALID_VALUE'], ['page', '0', 'INVALID_VALUE'],
    ]);
    assert.deepEqual(parse('series=1,5').series, [5]);
    assert.deepEqual(drops('min=2147483648&max=0'), [['min', '2147483648', 'INVALID_VALUE'], ['max', '0', 'INVALID_VALUE']]);
  });
  it('never reads a bare plus as ARS 10', () => {
    assert.deepEqual(drops('grade=ARS-10+'), [['grade', 'ARS-10 ', 'INVALID_VALUE']]);
    assert.deepEqual(drops('grade=ARS-10%2B,PSA-10plus,PSA-9.5,ARS-8.5').length, 4);
  });
  it('drops both prices when they are the wrong way round', () => {
    const { query, dropped } = parseListQuery('min=500&max=400');
    assert.deepEqual([query.minJpy, query.maxJpy], [null, null]);
    assert.deepEqual(dropped.map((d) => d.reason), ['MIN_ABOVE_MAX', 'MIN_ABOVE_MAX']);
    assert.deepEqual(drops('min=400&max=400'), []);
  });
  it('survives broken encoding, repeats and long keywords', () => {
    assert.deepEqual(drops('q=%E0%A4%A&series=5&series=6'), [['q', '%E0%A4%A', 'MALFORMED_ENCODING'], ['series', '6', 'REPEATED']]);
    assert.equal(parse('q=' + 'a'.repeat(100)).q.length, 100);
    assert.deepEqual(parseListQuery('q=' + 'a'.repeat(101)).dropped.map((d) => d.reason), ['TOO_LONG']);
  });
  it('tidies the keyword', () => {
    assert.equal(parse('q=+blue++eyes%E3%80%80x+').q, 'blue eyes x');
    assert.equal(parse('q=a%26b%3Dc%2C%2B%23').q, 'a&b=c,+#');
  });
});

describe('serializeListQuery', () => {
  it('is a stable round trip', () => {
    const urls = [
      '', 'q=a%26b%3Dc%2C%2B%23', 'series=2,7', 'company=ARS&grade=ARS-10plus,ARS-10', 'min=1&max=2147483647',
      'sort=price-desc', 'sort=price-asc', 'sort=count&page=3', 'grade=PSA-8.5,PSA-1.5,ARS-1',
    ];
    for (const url of urls) assert.equal(serializeListQuery(parse(url)), url);
    const messy = parse('?page=02&grade=ARS-9,PSA-10&series=6,5&q=++x&junk=1');
    const once = serializeListQuery(messy);
    assert.equal(once, 'q=x&series=5,6&grade=PSA-10,ARS-9&page=2');
    assert.deepEqual(parse(once), messy);
  });
  it('writes a canonical URL from untidy state', () => {
    const state: ListQuery = {
      ...empty, q: ' \uD800 x ', series: [6, 5, 6], company: 'PSA', minJpy: Number.NaN, page: 1.5,
      grades: [{ company: 'ARS', grade: '10' }, { company: 'PSA', grade: '9' }, { company: 'PSA', grade: '11' }],
    };
    assert.equal(serializeListQuery(state), 'q=x&series=5,6&company=PSA&grade=PSA-9');
  });
});

describe('grades', () => {
  it('converts tokens', () => {
    assert.deepEqual(parseGradeToken('ARS-10plus'), { company: 'ARS', grade: '10+' });
    for (const t of ['PSA-10plus', 'PSA-9.5', 'ARS-8.5', 'psa-10', 'PSA10', 'PSA-010', 'PSA-10 ', '']) assert.equal(parseGradeToken(t), null, t);
  });
  it('splits the buttons as designed, covering every grade once', () => {
    assert.deepEqual(GRADE_BUTTONS.map((b) => `${b.company} ${b.grades[0]}${b.andBelow ? ' down' : ''}`), [
      'PSA 10', 'PSA 9', 'PSA 8.5', 'PSA 8', 'PSA 7.5 down', 'ARS 10+', 'ARS 10', 'ARS 9', 'ARS 8', 'ARS 7 down',
    ]);
    assert.equal(GRADE_BUTTONS.flatMap((b) => b.grades).length, 29); // 18 PSA + 11 ARS
  });
  it('chooses columns', () => {
    assert.deepEqual(tokens(empty), ['PSA-10', 'ARS-10plus', 'ARS-10']);
    assert.deepEqual(tokens(parse('company=ARS')), ['ARS-10plus', 'ARS-10']);
    assert.deepEqual(tokens(parse('grade=ARS-9,PSA-9')), ['PSA-9', 'ARS-9']);
  });
});
