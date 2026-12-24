import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { selectCards } from '../src/core/card-list.ts';
import type { GradeSummary, ListCard } from '../src/core/card-list.ts';
import { formatGradeToken, parseGradeToken, parseListQuery } from '../src/core/list-query.ts';

// All prices are demo values.
/** 'PSA-10 5000 2026-12-01 4': grade, latest price, its date, sales in 180 days. */
function summary(text: string): GradeSummary {
  const [token = '', price, soldOn = '', count] = text.split(' ');
  const ref = parseGradeToken(token);
  assert.ok(ref, token);
  return { ...ref, latest: { saleId: `s-${token}`, priceJpy: Number(price), soldOn }, count180: Number(count) };
}
const card = (id: string, grades: string[] = [], extra: Partial<ListCard> = {}): ListCard => ({
  id, cardNumber: `DEMO-JP${id.padStart(3, '0')}`, series: 6, rarity: 'relief', grades: grades.map(summary), ...extra,
});
const select = (cards: ListCard[], search = '', ids: string[] | null = null) => {
  const { query, dropped } = parseListQuery(search);
  assert.deepEqual(dropped, []);
  return selectCards(cards, query, ids && new Set(ids));
};
const ids = (...args: Parameters<typeof select>) => select(...args).rows.map((r) => r.cardId).join(' ');
const columns = (...args: Parameters<typeof select>) => select(...args).columns.map(formatGradeToken).join(' ');

describe('selectCards: which cards', () => {
  const cards = [
    card('1', ['PSA-10 5000 2026-12-01 4']),
    card('2', ['ARS-9 3000 2026-12-02 1'], { series: 3, rarity: 'holographic' }),
    card('3'),
  ];
  it('lists cards without sales unless a company or grade is chosen', () => {
    assert.equal(ids(cards), '1 2 3');
    assert.equal(ids(cards, 'company=PSA'), '1');
    // ARS 9 has no column, but the card has a sale of the company.
    assert.equal(ids(cards, 'company=ARS'), '2');
    assert.equal(ids(cards, 'grade=PSA-10,ARS-9'), '2 1');
    assert.equal(ids(cards, 'grade=PSA-9'), '');
  });
  it('filters by series, rarity and keyword', () => {
    assert.equal(ids(cards, 'series=2,3'), '2');
    assert.equal(ids(cards, 'rarity=relief'), '1 3');
    assert.equal(ids(cards, 'q=x', ['3', '2']), '2 3');
    assert.equal(ids(cards, 'q=x', []), '');
  });
  it('checks the price of any column, both ends included', () => {
    const priced = [
      card('1', ['PSA-10 9000 2026-12-01 1', 'ARS-10 4000 2026-12-01 1']),
      card('2', ['PSA-10 5000 2026-12-01 1']),
      card('3', ['PSA-9 4500 2026-12-01 1']),
      card('4'),
    ];
    assert.equal(ids(priced, 'min=4000&max=5000'), '1 2');
    assert.equal(ids(priced, 'min=4001&max=4999'), '');
    assert.equal(ids(priced, 'min=5001'), '1');
    assert.equal(ids(priced, 'max=4000'), '1');
    // A chosen grade replaces the default columns; a company narrows them.
    assert.equal(ids(priced, 'grade=PSA-9&max=5000'), '3');
    assert.equal(ids(priced, 'company=PSA&max=5000'), '2');
  });
});

describe('selectCards: columns', () => {
  const low = 'PSA-7.5,PSA-7,PSA-6.5';
  it('uses the default columns even without sales', () => {
    assert.equal(columns([card('1')]), 'PSA-10 ARS-10plus ARS-10');
    assert.equal(columns([], 'company=ARS'), 'ARS-10plus ARS-10');
  });
  it('keeps a chosen ordinary grade without sales but drops a low one', () => {
    const cards = [card('1', ['PSA-7 100 2026-12-01 1', 'ARS-7 100 2026-12-01 1'])];
    assert.equal(columns(cards, `grade=PSA-8,${low},ARS-8,ARS-7,ARS-6`), 'PSA-8 PSA-7 ARS-8 ARS-7');
  });
  it('decides on the whole filtered result, not the page', () => {
    const cards = Array.from({ length: 24 }, (_, i) => card(String(i + 1), ['PSA-7 100 2026-12-02 1']));
    cards.push(card('25', ['PSA-6.5 100 2026-12-01 1']));
    assert.equal(columns(cards, `grade=${low}`), 'PSA-7 PSA-6.5');
    // Card 25 is filtered out, so its grade is no longer a column.
    assert.equal(columns(cards, `grade=${low}&q=x`, ['1']), 'PSA-7');
  });
  it('filters by price before choosing the columns', () => {
    const cards = [
      card('1', ['PSA-7.5 9000 2026-12-01 1']),
      card('2', ['PSA-7 500 2026-12-01 1', 'PSA-6.5 9000 2026-12-01 1']),
    ];
    // Card 1 goes, and 7.5 with it. Card 2 stays through 7; its 6.5 is shown although outside the range.
    assert.equal(ids(cards, `grade=${low}&max=1000`), '2');
    assert.equal(columns(cards, `grade=${low}&max=1000`), 'PSA-7 PSA-6.5');
  });
  it('gives an empty result when only unsold low grades are chosen', () => {
    for (const sort of ['', '&sort=price-desc', '&sort=price-asc', '&sort=count']) {
      assert.deepEqual(select([card('1', ['PSA-10 5000 2026-12-01 4']), card('2')], `grade=${low}${sort}`),
        { total: 0, page: 1, pageSize: 24, pageCount: 0, columns: [], rows: [] });
    }
  });
});

describe('selectCards: order', () => {
  it('sorts by the newest sale among the columns', () => {
    const cards = [
      card('1'),
      card('2', ['PSA-10 1 2026-01-01 0', 'ARS-10 1 2026-11-01 1']),
      card('3', ['PSA-10 1 2026-10-01 1', 'PSA-9 1 2026-12-20 1']),
      card('4', ['PSA-9 1 2026-12-25 1']),
    ];
    // Card 4 was sold last, but only in a grade that is not shown.
    assert.equal(ids(cards), '2 3 4 1');
    assert.equal(ids(cards, 'grade=PSA-10,PSA-9'), '4 3 2');
  });
  it('sorts by the price of the first column, cards without one last either way', () => {
    const cards = [
      card('1', ['ARS-10 99999 2026-12-01 1']),
      card('2', ['PSA-10 300 2026-12-01 1']),
      card('3', ['PSA-10 200 2026-12-01 1']),
    ];
    assert.equal(ids(cards, 'sort=price-desc'), '2 3 1');
    assert.equal(ids(cards, 'sort=price-asc'), '3 2 1');
  });
  it('takes the first column that is shown, not the first grade chosen', () => {
    const cards = [card('1', ['PSA-7 100 2026-12-01 1']), card('2', ['PSA-7 200 2026-12-01 1'])];
    assert.equal(ids(cards, 'grade=PSA-7.5,PSA-7&sort=price-desc'), '2 1');
  });
  it('sorts by the count of all companies and grades', () => {
    const cards = [
      card('1', ['PSA-10 1 2026-12-01 3']),
      card('2', ['PSA-10 1 2026-12-01 1', 'PSA-8 1 2026-12-01 1', 'ARS-9 1 2026-12-01 2']),
      card('3'),
    ];
    assert.equal(ids(cards, 'sort=count'), '2 1 3');
    assert.equal(select(cards, 'company=PSA&sort=count').rows[0]?.count180, 4);
  });
  it('breaks ties by card number, relief first, then numeric id', () => {
    const at = (id: string, cardNumber: string, rarity: ListCard['rarity'], grades: string[]) =>
      card(id, grades, { cardNumber, rarity });
    for (const grades of [[], ['PSA-10 5 2026-12-01 1']]) {
      const cards = [at('10', 'B-JP001', 'relief', grades), at('9', 'B-JP001', 'relief', grades),
        at('1', 'B-JP001', 'holographic', grades), at('20', 'A-JP001', 'holographic', grades)];
      for (const sort of ['', 'sort=price-desc', 'sort=price-asc', 'sort=count']) {
        assert.equal(ids(cards, sort), '20 9 10 1');
      }
    }
  });
  it('puts cards never sold behind equally ranked cards that were', () => {
    // Card 2 has a sale, but none in the columns shown nor in the last 180 days.
    const cards = [card('1'), card('2', ['PSA-3 100 2020-01-01 0'])];
    for (const sort of ['', 'sort=price-desc', 'sort=price-asc', 'sort=count']) assert.equal(ids(cards, sort), '2 1');
  });
  it('does not reorder the input', () => {
    const cards = [card('2'), card('1')];
    assert.equal(ids(cards), '1 2');
    assert.deepEqual(cards.map((c) => c.id), ['2', '1']);
  });
});

describe('selectCards: rows and pages', () => {
  it('fills one cell per column', () => {
    const row = select([card('1', ['PSA-10 5000 2026-12-01 3', 'ARS-10plus 9000 2024-01-01 2', 'PSA-8 1 2026-12-01 7'])]).rows[0];
    assert.deepEqual(row, {
      cardId: '1',
      cells: [
        { grade: { company: 'PSA', grade: '10' }, latest: { saleId: 's-PSA-10', priceJpy: 5000, soldOn: '2026-12-01' }, count180: 3, lowSample: false },
        { grade: { company: 'ARS', grade: '10+' }, latest: { saleId: 's-ARS-10plus', priceJpy: 9000, soldOn: '2024-01-01' }, count180: 2, lowSample: true },
        { grade: { company: 'ARS', grade: '10' }, latest: null, count180: 0, lowSample: true },
      ],
      count180: 12,
    });
  });
  it('splits the result into pages of 24', () => {
    const cards = Array.from({ length: 25 }, (_, i) => card(String(i + 1)));
    const page = (n: number) => {
      const r = select(cards, `page=${n}`);
      return [r.total, r.page, r.pageCount, r.rows.length, r.rows[0]?.cardId];
    };
    assert.deepEqual(page(1), [25, 1, 2, 24, '1']);
    assert.deepEqual(page(2), [25, 2, 2, 1, '25']);
    assert.deepEqual(page(3), [25, 3, 2, 0, undefined]);
    assert.equal(select(cards.slice(0, 24)).pageCount, 1);
  });
});
