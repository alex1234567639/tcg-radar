import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.ts';
import { parseRatePayload, RATE_API_SOURCE } from '../core/currency.ts';
import { toTokyoDate } from '../core/dates.ts';
import { createPool } from '../db/pool.ts';
import type { AppContext } from '../http/context.ts';

export const RATE_API_URL = 'https://open.er-api.com/v6/latest/JPY';
const TIMEOUT_MS = 10_000;
const CHECK_EVERY_MS = 3_600_000;

/** Writes go through the admin pool: the public role only needs to read. */
type RateContext = Pick<AppContext, 'config' | 'adminPool' | 'now' | 'fetch'>;

/** Fetches and stores today's rates. Throws, leaving the stored rates as they are, on any failure. */
export async function updateRates(ctx: RateContext): Promise<string> {
  if (ctx.config.dataset === 'demo') throw new Error('DATASET=demo never fetches real rates');
  const response = await ctx.fetch(RATE_API_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Rate service answered HTTP ${response.status}`);
  const result = parseRatePayload(await response.json(), ctx.now());
  if (!result.ok) throw new Error(`Rate response refused: ${result.error} ${result.currency ?? ''}`.trim());
  // One statement, so both currencies are stored or neither.
  await ctx.adminPool.query(
    `INSERT INTO exchange_rates (quote_currency, rate_date, rate, source, created_at)
     SELECT q, d, r, $4, $5 FROM unnest($1::text[], $2::date[], $3::numeric[]) AS t (q, d, r)
     ON CONFLICT (quote_currency, rate_date)
     DO UPDATE SET rate = excluded.rate, source = excluded.source, created_at = excluded.created_at`,
    [
      result.rates.map((r) => r.quote),
      result.rates.map((r) => r.rateDate),
      result.rates.map((r) => r.rate),
      RATE_API_SOURCE,
      ctx.now(),
    ],
  );
  return result.rates[0]!.rateDate;
}

/**
 * Updates unless it already succeeded today (Tokyo) or the site shows demo data. The service's own date
 * can still be yesterday's, so the time of the fetch is what counts.
 */
export async function updateRatesIfDue(ctx: RateContext): Promise<boolean> {
  if (ctx.config.dataset === 'demo') return false;
  const { rows } = await ctx.adminPool.query<{ last: Date | null }>(
    'SELECT max(created_at) AS last FROM exchange_rates WHERE source = $1',
    [RATE_API_SOURCE],
  );
  const last = rows[0]?.last;
  if (last && toTokyoDate(last) >= toTokyoDate(ctx.now())) return false;
  await updateRates(ctx);
  return true;
}

/** Checks now and then hourly, so a failed day is retried. Returns a function that stops it. */
export function scheduleRateUpdates(ctx: RateContext, onError: (error: unknown) => void): () => void {
  if (ctx.config.dataset === 'demo') return () => {};
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await updateRatesIfDue(ctx);
    } catch (error) {
      onError(error);
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => void run(), CHECK_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = loadConfig(process.env);
  const adminPool = createPool(config.adminDatabaseUrl);
  try {
    const date = await updateRates({ config, adminPool, now: () => new Date(), fetch: globalThis.fetch });
    console.log(`Stored rates dated ${date}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    await adminPool.end();
  }
}
