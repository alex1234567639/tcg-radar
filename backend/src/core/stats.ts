import { assertSingleDataset } from './dataset.ts';
import { addDays, isTokyoDate, toTokyoDate } from './dates.ts';
import { compareIds } from './ids.ts';
import type { GradeStats, MedianChange, Sale, StatsGroup, StatsPeriod, TokyoDate } from './types.ts';

export const LOW_SAMPLE_BELOW = 3;
export const OUTLIER_MIN_SAMPLE = 5;
const MODIFIED_Z_LIMIT = 3.5;
// Scales the MAD to a standard deviation for normally distributed data.
const MAD_TO_SIGMA = 1 / 0.6745;
// Without a floor, near-identical prices (MAD at or near 0) would flag trivial differences.
const MIN_LOG_DISTANCE = Math.log(1.5);
const EPSILON = 1e-9;

export interface StatsOptions {
  now: Date;
  period: StatsPeriod;
}

/** Keeps the first sale seen for each platform + listing id. */
export function dedupeSales(sales: readonly Sale[]): Sale[] {
  const seen = new Map<string, Sale>();
  for (const sale of sales) {
    const key = JSON.stringify([sale.platform, sale.listingId]);
    if (!seen.has(key)) seen.set(key, sale);
  }
  return [...seen.values()];
}

export function median(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError('median of no values');
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const upper = sorted[mid] as number;
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] as number) + upper) / 2;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** Null when the sample is too small to judge. */
export function findOutliers(sales: readonly Sale[]): Sale[] | null {
  if (sales.length < OUTLIER_MIN_SAMPLE) return null;
  const logs = sales.map((s) => Math.log(s.priceJpy));
  const centre = median(logs);
  const mad = median(logs.map((x) => Math.abs(x - centre)));
  const limit = Math.max(MODIFIED_Z_LIMIT * MAD_TO_SIGMA * mad, MIN_LOG_DISTANCE);
  return sales.filter((_, i) => Math.abs((logs[i] as number) - centre) > limit + EPSILON);
}

function assertValid(sale: Sale): void {
  if (!Number.isSafeInteger(sale.priceJpy) || sale.priceJpy <= 0) {
    throw new RangeError(`Sale ${sale.id}: price must be a positive integer`);
  }
  if (!isTokyoDate(sale.soldOn)) throw new RangeError(`Sale ${sale.id}: invalid date`);
}

const sameGroup = (a: StatsGroup, b: StatsGroup): boolean =>
  a.cardPrintId === b.cardPrintId && a.gradingCompany === b.gradingCompany && a.grade === b.grade;

const between = (sales: readonly Sale[], from: TokyoDate | null, to: TokyoDate): Sale[] =>
  sales.filter((s) => (from === null || s.soldOn >= from) && s.soldOn <= to);

function pickLatest(sales: readonly Sale[]): Sale | null {
  let latest: Sale | null = null;
  for (const s of sales) {
    // Only the day is known, so ties are broken by id to keep the result stable.
    if (!latest || s.soldOn > latest.soldOn || (s.soldOn === latest.soldOn && compareIds(s.id, latest.id) > 0)) latest = s;
  }
  return latest;
}

function roundPct(ratio: number): number {
  const tenths = Math.round(Math.abs(ratio) * 1000 + EPSILON);
  return tenths === 0 ? 0 : (Math.sign(ratio) * tenths) / 10;
}

function medianChange(current: readonly Sale[], previous: readonly Sale[] | null): MedianChange {
  const previousCount = previous?.length ?? null;
  if (previous === null) return { available: false, reason: 'no_previous_period', previousCount };
  if (current.length < LOW_SAMPLE_BELOW) return { available: false, reason: 'low_sample', previousCount };
  if (previous.length < LOW_SAMPLE_BELOW) {
    return { available: false, reason: 'previous_low_sample', previousCount };
  }
  const before = median(previous.map((s) => s.priceJpy));
  const after = median(current.map((s) => s.priceJpy));
  return {
    available: true,
    pct: roundPct((after - before) / before),
    previousMedianJpy: Math.round(before),
    previousCount: previous.length,
  };
}

function summarize(deduped: readonly Sale[], group: StatsGroup, { now, period }: StatsOptions): GradeStats {
  const own = deduped.filter((s) => sameGroup(s, group));
  own.forEach(assertValid);

  const to = toTokyoDate(now);
  const from = period === 'all' ? null : addDays(to, 1 - period);
  const current = between(own, from, to);
  const previous = period === 'all' || from === null ? null : between(own, addDays(from, -period), addDays(from, -1));

  const prices = current.map((s) => s.priceJpy);
  const empty = prices.length === 0;
  const latest = pickLatest(current);
  const outliers = findOutliers(current);
  const outlierIds = new Set((outliers ?? []).map((s) => s.id));
  const kept = current.filter((s) => !outlierIds.has(s.id)).map((s) => s.priceJpy);

  return {
    cardPrintId: group.cardPrintId,
    gradingCompany: group.gradingCompany,
    grade: group.grade,
    period,
    from,
    to,
    count: current.length,
    lowSample: current.length < LOW_SAMPLE_BELOW,
    latest: latest && { saleId: latest.id, priceJpy: latest.priceJpy, soldOn: latest.soldOn },
    medianJpy: empty ? null : Math.round(median(prices)),
    meanJpy: empty ? null : Math.round(mean(prices)),
    minJpy: empty ? null : prices.reduce((a, b) => Math.min(a, b)),
    maxJpy: empty ? null : prices.reduce((a, b) => Math.max(a, b)),
    outlierStatus: outliers ? 'evaluated' : 'insufficient_sample',
    outlierSaleIds: [...outlierIds],
    // At least half of the logs lie within the MAD of the centre, so `kept` is never empty here.
    meanExcludingOutliersJpy: outliers ? Math.round(mean(kept)) : null,
    change: medianChange(current, previous),
    includesDemo: [...current, ...(previous ?? [])].some((s) => s.isDemo),
  };
}

/**
 * Statistics for one card, company and grade. Other sales in the input are ignored, never mixed in.
 * Throws MixedDatasetError if the input holds both demo and real sales.
 */
export function computeGradeStats(sales: readonly Sale[], group: StatsGroup, options: StatsOptions): GradeStats {
  assertSingleDataset(sales);
  return summarize(dedupeSales(sales), group, options);
}

/** One result for each card, company and grade that appears in the input. Throws MixedDatasetError likewise. */
export function computeAllGradeStats(sales: readonly Sale[], options: StatsOptions): GradeStats[] {
  assertSingleDataset(sales);
  const groups = new Map<string, Sale[]>();
  for (const sale of dedupeSales(sales)) {
    const key = JSON.stringify([sale.cardPrintId, sale.gradingCompany, sale.grade]);
    const list = groups.get(key);
    if (list) list.push(sale);
    else groups.set(key, [sale]);
  }
  return [...groups.values()].map((list) => summarize(list, list[0] as Sale, options));
}
