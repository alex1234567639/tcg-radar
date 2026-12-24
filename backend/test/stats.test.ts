import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isTokyoDate, makeDate, toTokyoDate } from '../src/core/dates.ts';
import { computeAllGradeStats, computeGradeStats, dedupeSales, findOutliers, median } from '../src/core/stats.ts';
import type { Sale, StatsGroup, StatsPeriod } from '../src/core/types.ts';

// All prices are demo values.
let seq = 0;
const sale = (soldOn: string, priceJpy: number, extra: Partial<Sale> = {}): Sale => {
  const id = `s${String(++seq).padStart(4, '0')}`;
  return {
    id, cardPrintId: 'c1', gradingCompany: 'PSA', grade: '10', platform: 'demo', listingId: id,
    url: 'https://example.com/', priceJpy, soldOn, isDemo: true, ...extra,
  };
};
const group: StatsGroup = { cardPrintId: 'c1', gradingCompany: 'PSA', grade: '10' };
const now = new Date('2026-03-31T03:00:00Z');
const stats = (sales: Sale[], period: StatsPeriod = 7, clock = now) =>
  computeGradeStats(sales, group, { now: clock, period });
const prices = (...p: number[]) => p.map((x) => sale('2026-03-30', x));

describe('dates', () => {
  it('changes day at 15:00 UTC', () => {
    assert.equal(toTokyoDate(new Date('2026-03-31T14:59:59Z')), '2026-03-31');
    assert.equal(toTokyoDate(new Date('2026-03-31T15:00:00Z')), '2026-04-01');
    assert.throws(() => toTokyoDate(new Date('x')), RangeError);
  });
  it('rejects dates that do not exist', () => {
    assert.equal(makeDate(2026, 2, 29), null);
    assert.equal(makeDate(2024, 2, 29), '2024-02-29');
    assert.equal(isTokyoDate('2026-13-01'), false);
  });
});

describe('computeGradeStats', () => {
  it('computes the basic figures', () => {
    const r = stats([sale('2026-03-28', 100), sale('2026-03-30', 200), sale('2026-03-29', 600), sale('2026-03-25', 101)]);
    // sorted 100,101,200,600: median 150.5 -> 151; mean 1001/4 = 250.25 -> 250
    assert.deepEqual([r.count, r.medianJpy, r.meanJpy, r.minJpy, r.maxJpy], [4, 151, 250, 100, 600]);
    assert.equal(r.latest?.priceJpy, 200);
    assert.equal(r.latest?.soldOn, '2026-03-30');
    assert.deepEqual([r.from, r.to], ['2026-03-25', '2026-03-31']);
    assert.equal(r.lowSample, false);
  });

  it('uses inclusive windows of equal length', () => {
    const sales = [
      sale('2026-03-31', 120), sale('2026-03-28', 120), sale('2026-03-25', 120),
      sale('2026-03-24', 100), sale('2026-03-20', 100), sale('2026-03-18', 100),
      sale('2026-03-17', 9999),
    ];
    const r = stats(sales);
    assert.equal(r.count, 3);
    assert.deepEqual(r.change, { available: true, pct: 20, previousMedianJpy: 100, previousCount: 3 });
  });

  it('moves the window at Tokyo midnight', () => {
    const sales = [sale('2026-03-25', 100)];
    assert.equal(stats(sales, 7, new Date('2026-03-31T14:59:59Z')).count, 1);
    assert.equal(stats(sales, 7, new Date('2026-03-31T15:00:00Z')).count, 0);
  });

  it('ignores sales dated after today', () => {
    assert.equal(stats([sale('2026-04-01', 100)], 'all').count, 0);
  });

  it('rounds falls and rises symmetrically', () => {
    const before = [1, 2, 3].map(() => sale('2026-03-20', 10000));
    const change = (p: number) => {
      const c = stats([...before, ...prices(p, p, p)]).change;
      return c.available ? c.pct : null;
    };
    assert.equal(change(8775), -12.3); // -12.25
    assert.equal(change(11225), 12.3); // +12.25
    assert.equal(change(10000), 0);
  });

  it('gives no change when either period is small, or for all time', () => {
    const three = prices(1, 1, 1);
    const old = [sale('2026-03-20', 1), sale('2026-03-20', 1)];
    assert.deepEqual(stats(prices(1, 1)).change, { available: false, reason: 'low_sample', previousCount: 0 });
    assert.deepEqual(stats([...three, ...old]).change, { available: false, reason: 'previous_low_sample', previousCount: 2 });
    assert.deepEqual(stats(three, 'all').change, { available: false, reason: 'no_previous_period', previousCount: null });
  });

  it('handles 0, 2 and 3 sales', () => {
    const none = stats([]);
    assert.deepEqual([none.count, none.lowSample, none.latest, none.medianJpy, none.meanJpy, none.minJpy, none.includesDemo],
      [0, true, null, null, null, null, false]);
    const two = stats(prices(100, 300));
    assert.deepEqual([two.lowSample, two.medianJpy], [true, 200]);
    assert.equal(stats(prices(1, 2, 3)).lowSample, false);
  });

  it('counts a listing once per platform', () => {
    const a = sale('2026-03-30', 100, { listingId: 'x' });
    const again = sale('2026-03-20', 900, { listingId: 'x' });
    const elsewhere = sale('2026-03-30', 300, { listingId: 'x', platform: 'other' });
    assert.deepEqual(dedupeSales([a, again, elsewhere]), [a, elsewhere]);
    const r = stats([a, again, elsewhere]);
    assert.equal(r.count, 2);
    assert.equal(r.change.previousCount, 0);
    const key = [sale('2026-03-30', 1, { platform: 'a', listingId: 'b|c' }), sale('2026-03-30', 1, { platform: 'a|b', listingId: 'c' })];
    assert.equal(dedupeSales(key).length, 2);
  });

  it('never mixes cards, companies or grades', () => {
    const mixed = [
      sale('2026-03-30', 100), sale('2026-03-30', 200, { grade: '9' }),
      sale('2026-03-30', 300, { gradingCompany: 'ARS' }), sale('2026-03-30', 400, { gradingCompany: 'ARS', grade: '10+' }),
      sale('2026-03-30', 500, { cardPrintId: 'c2' }),
    ];
    assert.equal(stats(mixed).maxJpy, 100);
    const all = computeAllGradeStats(mixed, { now, period: 30 });
    assert.deepEqual(all.map((g) => [g.cardPrintId, g.gradingCompany, g.grade, g.medianJpy]), [
      ['c1', 'PSA', '10', 100], ['c1', 'PSA', '9', 200], ['c1', 'ARS', '10', 300], ['c1', 'ARS', '10+', 400], ['c2', 'PSA', '10', 500],
    ]);
  });

  it('breaks same-day ties the same way in any order', () => {
    const [a, b] = [sale('2026-03-30', 1), sale('2026-03-30', 2)];
    assert.equal(stats([a, b]).latest?.saleId, b.id);
    assert.equal(stats([b, a]).latest?.saleId, b.id);
  });

  it('reports demo data and refuses invalid prices', () => {
    assert.equal(stats([sale('2026-03-30', 1, { isDemo: false })]).includesDemo, false);
    assert.equal(stats([sale('2026-03-20', 1)]).includesDemo, true);
    assert.throws(() => stats(prices(0)), RangeError);
    assert.throws(() => stats(prices(1.5)), RangeError);
  });
});

describe('outliers', () => {
  it('flags without removing from the median', () => {
    // logs of 100,110,120,130,1000: median ln120; deviations .182 .087 0 .080 2.120; MAD .087; limit .4515
    const r = stats(prices(100, 110, 120, 130, 1000));
    assert.equal(r.outlierSaleIds.length, 1);
    assert.deepEqual([r.count, r.medianJpy, r.meanJpy, r.meanExcludingOutliersJpy, r.maxJpy], [5, 120, 292, 115, 1000]);
  });
  it('flags low prices too', () => {
    assert.deepEqual(findOutliers(prices(100, 110, 120, 130, 10))?.map((s) => s.priceJpy), [10]);
  });
  it('with MAD = 0 flags only beyond 1.5 times', () => {
    const flagged = (p: number) => findOutliers(prices(1000, 1000, 1000, 1000, p))?.map((s) => s.priceJpy);
    assert.deepEqual(flagged(1001), []);
    assert.deepEqual(flagged(1500), []);
    assert.deepEqual(flagged(1501), [1501]);
    assert.deepEqual(flagged(600), [600]);
    assert.deepEqual(flagged(1000), []);
  });
  it('accepts a wide but even spread', () => {
    assert.deepEqual(findOutliers(prices(100, 200, 400, 800, 1600)), []);
  });
  it('does not judge fewer than five sales', () => {
    const r = stats(prices(100, 100, 100, 100000));
    assert.deepEqual([r.outlierStatus, r.outlierSaleIds, r.meanExcludingOutliersJpy], ['insufficient_sample', [], null]);
  });
});

it('median does not reorder its input', () => {
  const v = [3, 1, 2];
  assert.equal(median(v), 2);
  assert.deepEqual(v, [3, 1, 2]);
  assert.throws(() => median([]), RangeError);
});
