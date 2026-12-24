import { assertSingleDataset } from './dataset.ts';
import { addDays, daysBetween, isTokyoDate, toTokyoDate } from './dates.ts';
import { dedupeSales, median } from './stats.ts';
import type { Sale, StatsPeriod, TokyoDate } from './types.ts';

export type LineUnit = 'month' | 'quarter';

/** The longest "all" period, in calendar months touched, that is still drawn by month. */
export const MAX_MONTHLY_MONTHS = 24;

export interface MedianPoint {
  on: TokyoDate;
  medianJpy: number;
}

export interface PriceLines {
  /** Inclusive Tokyo dates; `from` is null only for 'all' without any sale. */
  from: TokyoDate | null;
  to: TokyoDate;
  /** Null when only the sales themselves are drawn (7 and 30 days). */
  lineUnit: LineUnit | null;
  lines: MedianPoint[][];
}

function assertValid(sale: Sale): void {
  if (!Number.isSafeInteger(sale.priceJpy) || sale.priceJpy <= 0) {
    throw new RangeError(`Sale ${sale.id}: price must be a positive integer`);
  }
  if (!isTokyoDate(sale.soldOn)) throw new RangeError(`Sale ${sale.id}: invalid date`);
}

const monthIndex = (date: TokyoDate): number => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;

function bucketStart(date: TokyoDate, unit: LineUnit): TokyoDate {
  if (unit === 'month') return `${date.slice(0, 7)}-01`;
  const month = Math.floor((Number(date.slice(5, 7)) - 1) / 3) * 3 + 1;
  return `${date.slice(0, 5)}${String(month).padStart(2, '0')}-01`;
}

function bucketEnd(start: TokyoDate, unit: LineUnit): TokyoDate {
  // The longest month and quarter: from a first day this always lands in the next one.
  const inNext = addDays(start, unit === 'month' ? 31 : 92);
  return addDays(bucketStart(inNext, unit), -1);
}

/** With an even number of days there are two middle days; the earlier one is used. */
const middleDay = (from: TokyoDate, to: TokyoDate): TokyoDate => addDays(from, Math.floor(daysBetween(from, to) / 2));

function buildLine(sales: readonly Sale[], from: TokyoDate, to: TokyoDate, unit: LineUnit): MedianPoint[] {
  const buckets = new Map<TokyoDate, number[]>();
  for (const s of sales) {
    const start = bucketStart(s.soldOn, unit);
    const prices = buckets.get(start);
    if (prices) prices.push(s.priceJpy);
    else buckets.set(start, [s.priceJpy]);
  }
  // One point is not a line.
  if (buckets.size < 2) return [];
  return [...buckets]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([start, prices]) => {
      const end = bucketEnd(start, unit);
      return {
        on: middleDay(start < from ? from : start, end > to ? to : end),
        medianJpy: Math.round(median(prices)),
      };
    });
}

/**
 * Median lines of the price chart. Each group holds the sales of one card, company and grade; the
 * lines come back in the same order and share one unit and one period, so they can be compared.
 * Months without sales give no point. Throws MixedDatasetError if the groups together hold both
 * demo and real sales.
 */
export function buildPriceLines(
  groups: readonly (readonly Sale[])[],
  { now, period }: { now: Date; period: StatsPeriod },
): PriceLines {
  const all = groups.flat();
  assertSingleDataset(all);
  all.forEach(assertValid);

  const to = toTokyoDate(now);
  const start = period === 'all' ? null : addDays(to, 1 - period);
  const current = groups.map((sales) =>
    dedupeSales(sales).filter((s) => (start === null || s.soldOn >= start) && s.soldOn <= to));

  let from = start;
  if (from === null) {
    for (const s of current.flat()) if (from === null || s.soldOn < from) from = s.soldOn;
  }

  let lineUnit: LineUnit | null = 'month';
  if (period === 7 || period === 30) lineUnit = null;
  else if (period === 'all' && from !== null && monthIndex(to) - monthIndex(from) + 1 > MAX_MONTHLY_MONTHS) {
    lineUnit = 'quarter';
  }

  return {
    from,
    to,
    lineUnit,
    lines: current.map((sales) => (from === null || lineUnit === null ? [] : buildLine(sales, from, to, lineUnit))),
  };
}
