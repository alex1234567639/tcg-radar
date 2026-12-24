import type { Dataset } from './dataset.ts';
import { daysBetween, toTokyoDate } from './dates.ts';
import type { TokyoDate } from './types.ts';

export type QuoteCurrency = 'TWD' | 'USD';
const QUOTES: readonly QuoteCurrency[] = ['TWD', 'USD'];

/** Stored as `source` for made-up rates, which must never appear beside real prices. */
export const DEMO_RATE_SOURCE = 'demo';

export interface ExchangeRate {
  quote: QuoteCurrency;
  rateDate: TokyoDate;
  /** Units of `quote` for 1 JPY. */
  rate: number;
  source: string;
}

const isUsableRate = (rate: unknown): rate is number =>
  typeof rate === 'number' && Number.isFinite(rate) && rate > 0;

/** An approximate value in whole units. The same formula is given to the frontend, so both agree. */
export function convertJpy(priceJpy: number, rate: number): number {
  if (!Number.isSafeInteger(priceJpy) || priceJpy <= 0) throw new RangeError('Price must be a positive integer');
  if (!isUsableRate(rate)) throw new RangeError('Rate must be a positive number');
  return Math.round(priceJpy * rate);
}

export type CurrentRate = ExchangeRate & { ageDays: number; isDemo: boolean };

/** The latest rate dated on or before `on`, or null if there is none. */
export function findRate(
  rates: readonly ExchangeRate[],
  { quote, on, dataset }: { quote: QuoteCurrency; on: TokyoDate; dataset: Dataset },
): CurrentRate | null {
  let found: ExchangeRate | null = null;
  for (const r of rates) {
    if (r.quote !== quote || r.rateDate > on) continue;
    if (dataset === 'real' && r.source === DEMO_RATE_SOURCE) continue;
    if (!isUsableRate(r.rate)) throw new RangeError(`Unusable ${quote} rate for ${r.rateDate}`);
    if (!found || r.rateDate > found.rateDate) found = r;
  }
  return found && { ...found, ageDays: daysBetween(found.rateDate, on), isDemo: found.source === DEMO_RATE_SOURCE };
}

// ---------- ExchangeRate-API open access endpoint ----------

export const RATE_API_SOURCE = 'exchangerate-api-open';

export type RatePayloadError =
  | 'NOT_AN_OBJECT'
  | 'RESULT_NOT_SUCCESS'
  | 'WRONG_BASE'
  | 'INVALID_TIME'
  | 'RATES_MISSING'
  | 'INVALID_RATE';

export type RatePayloadResult =
  | { ok: true; rates: ExchangeRate[]; updatedAt: Date }
  | { ok: false; error: RatePayloadError; currency: QuoteCurrency | null };

const DAY_SECONDS = 86_400;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Checks the parsed JSON body of https://open.er-api.com/v6/latest/JPY. All or nothing: if one currency
 * is unusable the whole answer is refused and the caller keeps showing the last stored rates.
 */
export function parseRatePayload(payload: unknown, now: Date): RatePayloadResult {
  const fail = (error: RatePayloadError, currency: QuoteCurrency | null = null): RatePayloadResult =>
    ({ ok: false, error, currency });

  if (!isObject(payload)) return fail('NOT_AN_OBJECT');
  if (payload.result !== 'success') return fail('RESULT_NOT_SUCCESS');
  if (payload.base_code !== 'JPY') return fail('WRONG_BASE');

  const seconds = payload.time_last_update_unix;
  // Allow a day of clock difference; much more means the unit is not seconds.
  const latest = now.getTime() / 1000 + DAY_SECONDS;
  if (typeof seconds !== 'number' || !Number.isInteger(seconds) || seconds <= 0 || !(seconds <= latest)) {
    return fail('INVALID_TIME');
  }
  if (!isObject(payload.rates)) return fail('RATES_MISSING');

  const updatedAt = new Date(seconds * 1000);
  const rateDate = toTokyoDate(updatedAt);
  const rates: ExchangeRate[] = [];
  for (const quote of QUOTES) {
    const rate = Object.hasOwn(payload.rates, quote) ? payload.rates[quote] : undefined;
    if (!isUsableRate(rate)) return fail('INVALID_RATE', quote);
    rates.push({ quote, rateDate, rate, source: RATE_API_SOURCE });
  }
  return { ok: true, rates, updatedAt };
}
