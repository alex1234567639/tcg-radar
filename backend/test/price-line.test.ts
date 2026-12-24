import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MixedDatasetError } from '../src/core/dataset.ts';
import { buildPriceLines } from '../src/core/price-line.ts';
import type { Sale, StatsPeriod } from '../src/core/types.ts';

// All prices are demo values.
let seq = 0;
const sale = (soldOn: string, priceJpy = 100, extra: Partial<Sale> = {}): Sale => {
  const id = String(++seq);
  return {
    id, cardPrintId: '1', gradingCompany: 'PSA', grade: '10', platform: 'demo', listingId: id,
    url: 'https://example.com/', priceJpy, soldOn, isDemo: true, ...extra,
  };
};
const build = (groups: Sale[][], period: StatsPeriod, today = '2026-12-25') =>
  buildPriceLines(groups, { now: new Date(`${today}T03:00:00Z`), period });
/** 'date price' of each point of the first line. */
const line = (sales: Sale[], period: StatsPeriod, today?: string) =>
  build([sales], period, today).lines[0]?.map((p) => `${p.on} ${p.medianJpy}`);

describe('buildPriceLines', () => {
  it('puts each monthly median in the middle of the part of the month inside the period', () => {
    // 180 days: 06-29 to 12-25.
    const sales = [sale('2026-06-30', 1), sale('2026-07-31', 2), sale('2026-09-01', 3), sale('2026-12-01', 4)];
    // June 29-30: two days, the earlier. July: 31 days. September: 30 days, the 15th. December 1-25: the 13th.
    assert.deepEqual(line(sales, 180), ['2026-06-29 1', '2026-07-16 2', '2026-09-15 3', '2026-12-13 4']);
  });

  it('separates sales on either side of a month boundary', () => {
    assert.deepEqual(line([sale('2026-10-31', 10), sale('2026-11-01', 30)], 90), ['2026-10-16 10', '2026-11-15 30']);
  });

  it('handles February in leap and common years', () => {
    const march = sale('2024-03-01');
    assert.deepEqual(line([sale('2024-02-29'), march], 90, '2024-04-30'), ['2024-02-15 100', '2024-03-16 100']);
    assert.deepEqual(line([sale('2026-02-28'), sale('2026-03-01')], 90, '2026-04-30'),
      ['2026-02-14 100', '2026-03-16 100']);
  });

  it('handles a one-day part at each end of the period', () => {
    // 90 days to 2026-12-01 start on 2026-09-03.
    assert.deepEqual(line([sale('2026-09-03'), sale('2026-12-01')], 90, '2026-12-01'),
      ['2026-09-16 100', '2026-12-01 100']);
    // 180 days to 2026-12-26 start on 2026-06-30.
    assert.deepEqual(line([sale('2026-06-30'), sale('2026-12-26')], 180, '2026-12-26'),
      ['2026-06-30 100', '2026-12-13 100']);
  });

  it('includes both ends of the period and nothing outside, including later than today', () => {
    const sales = [sale('2026-06-28', 9000), sale('2026-06-29', 10), sale('2026-12-25', 20), sale('2026-12-26', 9000)];
    assert.deepEqual(line(sales, 180), ['2026-06-29 10', '2026-12-13 20']);
  });

  it('takes today from the Tokyo clock', () => {
    const at = (iso: string) => buildPriceLines([], { now: new Date(iso), period: 7 });
    assert.deepEqual([at('2026-12-25T14:59:59Z').to, at('2026-12-25T15:00:00Z').to], ['2026-12-25', '2026-12-26']);
  });

  it('counts a listing once, keeps outliers and rounds the median', () => {
    const first = sale('2026-11-01', 100);
    const sales = [first, { ...first, id: 'again', priceJpy: 1 }, sale('2026-11-02', 101), sale('2026-12-01', 100),
      sale('2026-12-02', 110), sale('2026-12-03', 90000)];
    assert.deepEqual(line(sales, 90), ['2026-11-15 101', '2026-12-13 110']);
  });

  it('is empty when only one month has sales', () => {
    const r = build([[sale('2026-11-01'), sale('2026-11-30')], [sale('2026-10-20'), sale('2026-12-20')], []], 180);
    assert.deepEqual(r.lines.map((l) => l.length), [0, 2, 0]);
  });

  it('draws no line for 7 and 30 days', () => {
    const sales = [sale('2026-11-30'), sale('2026-12-20')];
    assert.deepEqual(build([sales], 30), { from: '2026-11-26', to: '2026-12-25', lineUnit: null, lines: [[]] });
    assert.deepEqual(build([sales], 7), { from: '2026-12-19', to: '2026-12-25', lineUnit: null, lines: [[]] });
  });

  it('starts "all" at the earliest sale of any group, and every line uses that start', () => {
    const r = build([[sale('2026-10-31', 5), sale('2026-12-01', 6)], [sale('2026-10-11', 7), sale('2026-11-01', 8)]], 'all');
    assert.deepEqual([r.from, r.lineUnit], ['2026-10-11', 'month']);
    // October 11-31: 21 days, the 21st, also for the group whose own first sale is later.
    assert.deepEqual(r.lines, [
      [{ on: '2026-10-21', medianJpy: 5 }, { on: '2026-12-13', medianJpy: 6 }],
      [{ on: '2026-10-21', medianJpy: 7 }, { on: '2026-11-15', medianJpy: 8 }],
    ]);
  });

  it('switches from months to quarters above 24 calendar months', () => {
    // January 2025 to December 2026 is 24 months, whatever the day; December 2024 makes it 25.
    assert.equal(build([[sale('2025-01-01')]], 'all').lineUnit, 'month');
    assert.equal(build([[sale('2025-01-31')]], 'all').lineUnit, 'month');
    assert.equal(build([[sale('2024-12-31')]], 'all').lineUnit, 'quarter');
  });

  it('uses quarters for every group when one of them is long', () => {
    const r = build([[sale('2026-09-30', 1), sale('2026-10-01', 3)], [sale('2024-02-10', 5), sale('2024-04-01', 7)]], 'all');
    assert.equal(r.lineUnit, 'quarter');
    assert.deepEqual(r.lines, [
      // July-September: 92 days, the 46th. October 1 to December 25: 86 days, the 43rd.
      [{ on: '2026-08-15', medianJpy: 1 }, { on: '2026-11-12', medianJpy: 3 }],
      // February 10 to March 31, 2024: 51 days, the 26th. April-June: 91 days, the 46th.
      [{ on: '2024-03-06', medianJpy: 5 }, { on: '2024-05-16', medianJpy: 7 }],
    ]);
  });

  it('is empty when only one quarter has sales', () => {
    const r = build([[sale('2024-01-01'), sale('2024-03-31')]], 'all');
    assert.deepEqual([r.lineUnit, r.lines], ['quarter', [[]]]);
  });

  it('handles no sales', () => {
    assert.deepEqual(build([[], []], 'all'), { from: null, to: '2026-12-25', lineUnit: 'month', lines: [[], []] });
    assert.deepEqual(build([], 180), { from: '2026-06-29', to: '2026-12-25', lineUnit: 'month', lines: [] });
    // A sale dated after today does not start the period.
    assert.equal(build([[sale('2027-01-01')]], 'all').from, null);
  });

  it('refuses demo and real sales together, within a group or across groups', () => {
    const real = sale('2026-12-01', 100, { isDemo: false });
    assert.throws(() => build([[sale('2026-12-01'), real]], 180), MixedDatasetError);
    assert.throws(() => build([[sale('2026-12-01')], [real]], 180), MixedDatasetError);
    assert.throws(() => build([[], [real], [sale('2020-01-01')]], 7), MixedDatasetError);
  });

  it('refuses unusable prices and dates', () => {
    assert.throws(() => build([[sale('2026-12-01', 0)]], 180), RangeError);
    assert.throws(() => build([[sale('2026-02-30')]], 180), RangeError);
  });
});
