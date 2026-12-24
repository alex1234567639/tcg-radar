import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MixedDatasetError, selectDataset } from '../src/core/dataset.ts';
import { rankMostTraded, rankMovers } from '../src/core/rankings.ts';
import type { RankingOptions } from '../src/core/rankings.ts';
import { computeAllGradeStats, computeGradeStats } from '../src/core/stats.ts';
import type { Sale } from '../src/core/types.ts';

// All prices are demo values. 30 days to 2026-03-31 start on 03-02; the previous 30 start on 01-31.
const options: RankingOptions = { now: new Date('2026-03-31T03:00:00Z'), period: 30, limit: 3 };
const NOW = '2026-03-20';
const BEFORE = '2026-02-10';
let seq = 0;
const sales = (cardPrintId: string, soldOn: string, prices: number[], extra: Partial<Sale> = {}): Sale[] =>
  prices.map((priceJpy) => {
    const id = String(++seq);
    return {
      id, cardPrintId, gradingCompany: 'PSA', grade: '10', platform: 'demo', listingId: id,
      url: 'https://example.com/', priceJpy, soldOn, isDemo: true, ...extra,
    };
  });
const move = (card: string, from: number, to: number, extra: Partial<Sale> = {}) =>
  [...sales(card, BEFORE, [from, from, from], extra), ...sales(card, NOW, [to, to, to], extra)];

describe('rankMovers', () => {
  const show = (input: Sale[], o = options) => {
    const { up, down } = rankMovers(input, o);
    const text = (m: (typeof up)[number]) => `${m.cardPrintId} ${m.gradingCompany}${m.grade} ${m.change.pct}`;
    return { up: up.map(text), down: down.map(text) };
  };
  it('ranks rises and falls apart and leaves out no change', () => {
    const input = [...move('1', 1000, 1100), ...move('2', 1000, 1250), ...move('3', 1000, 900), ...move('4', 1000, 700),
      ...move('5', 1000, 1000), ...move('6', 1000, 1010), ...move('7', 1000, 1020)];
    assert.deepEqual(show(input), { up: ['2 PSA10 25', '1 PSA10 10', '7 PSA10 2'], down: ['4 PSA10 -30', '3 PSA10 -10'] });
  });
  it('leaves out groups with fewer than 3 sales in either period', () => {
    const input = [
      ...sales('1', BEFORE, [100, 100, 100]), ...sales('1', NOW, [900, 900]),
      ...sales('2', BEFORE, [100, 100]), ...sales('2', NOW, [900, 900, 900]),
      // Three in all, but never three of one company and grade.
      ...sales('3', BEFORE, [100, 100, 100]), ...sales('3', NOW, [900, 900]), ...sales('3', NOW, [900], { grade: '9' }),
    ];
    assert.deepEqual(show(input), { up: [], down: [] });
  });
  it('breaks ties by sample size, card, company, then grade', () => {
    const input = [
      ...move('10', 100, 200), ...move('9', 100, 200, { gradingCompany: 'ARS' }),
      ...move('9', 100, 200, { gradingCompany: 'ARS', grade: '10+' }), ...move('9', 100, 200, { grade: '9' }),
      ...move('11', 100, 200), ...sales('11', NOW, [200]),
    ];
    const want = ['11 PSA10 100', '9 PSA9 100', '9 ARS10+ 100', '9 ARS10 100', '10 PSA10 100'];
    assert.deepEqual(show(input, { ...options, limit: 9 }).up, want);
    assert.deepEqual(show([...input].reverse(), { ...options, limit: 9 }).up, want);
  });
});

describe('rankMostTraded', () => {
  it('counts all grades of a card within the period, once per listing', () => {
    const a = sales('1', NOW, [100, 100]);
    const input = [
      ...a, { ...a[0]!, id: 'again' }, ...sales('1', '2026-03-02', [100], { gradingCompany: 'ARS' }),
      ...sales('1', '2026-03-01', [100, 100, 100]), ...sales('2', NOW, [100, 100]), ...sales('3', BEFORE, [100]),
    ];
    assert.deepEqual(rankMostTraded(input, options), [
      { cardPrintId: '1', count: 3, lastSoldOn: NOW, includesDemo: true },
      { cardPrintId: '2', count: 2, lastSoldOn: NOW, includesDemo: true },
    ]);
  });
  it('breaks ties by the latest sale, then numeric id', () => {
    const input = [...sales('10', NOW, [1]), ...sales('9', NOW, [1]), ...sales('8', '2026-03-19', [1]), ...sales('7', '2026-03-21', [1])];
    for (const list of [input, [...input].reverse()]) {
      assert.deepEqual(rankMostTraded(list, { ...options, limit: 9 }).map((c) => c.cardPrintId), ['7', '9', '10', '8']);
      assert.equal(rankMostTraded(list, options).length, 3);
    }
  });
});

describe('datasets', () => {
  const mixed = [...sales('1', NOW, [100]), ...sales('1', NOW, [900], { isDemo: false })];
  it('refuses to combine demo and real sales', () => {
    const group = { cardPrintId: '1', gradingCompany: 'PSA', grade: '10' } as const;
    assert.throws(() => computeGradeStats(mixed, group, options), MixedDatasetError);
    assert.throws(() => computeAllGradeStats(mixed, options), MixedDatasetError);
    assert.throws(() => rankMovers(mixed, options), MixedDatasetError);
    assert.throws(() => rankMostTraded(mixed, options), MixedDatasetError);
  });
  it('selects one of them', () => {
    const real = computeAllGradeStats(selectDataset(mixed, 'real'), options);
    assert.deepEqual(real.map((s) => [s.medianJpy, s.includesDemo]), [[900, false]]);
    assert.deepEqual(computeAllGradeStats(selectDataset(mixed, 'demo'), options).map((s) => s.medianJpy), [100]);
  });
});

it('picks the larger numeric id for same-day sales', () => {
  const [a] = sales('1', NOW, [100], { id: '9' });
  const [b] = sales('1', NOW, [200], { id: '10' });
  assert.equal(computeAllGradeStats([a!, b!], options)[0]?.latest?.saleId, '10');
  assert.equal(computeAllGradeStats([b!, a!], options)[0]?.latest?.saleId, '10');
});
