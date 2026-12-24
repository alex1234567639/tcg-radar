import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { RATE_API_URL, updateRates, updateRatesIfDue } from '../src/cli/update-rates.ts';
import { loadConfig } from '../src/config.ts';
import type { Dataset } from '../src/core/dataset.ts';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './helpers/db.ts';

// The payload is written from the documented shape as remembered; it has not been compared with a real answer.
const payload = {
  result: 'success', base_code: 'JPY', time_last_update_unix: Date.parse('2026-12-24T00:02:00Z') / 1000,
  rates: { TWD: 0.21, USD: 0.0066 },
};

describe('rate updates', { skip: !TEST_DATABASE_URL }, () => {
  let db: TestDatabase;
  before(async () => { db = await createTestDatabase(); });
  after(async () => { await db?.drop(); });

  const calls: string[] = [];
  const context = (body: unknown, { status = 200, dataset = 'real' as Dataset, now = '2026-12-25T03:00:00Z' } = {}) => ({
    config: loadConfig({ DATASET: dataset, DATABASE_URL: db.url }),
    adminPool: db.pool,
    now: () => new Date(now),
    fetch: (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify(body), { status });
    }) as typeof fetch,
  });
  const stored = async () =>
    (await db.pool.query('SELECT quote_currency AS q, rate_date AS d, rate::float AS r FROM exchange_rates ORDER BY 1')).rows;

  it('never goes out on a demo site', async () => {
    assert.equal(await updateRatesIfDue(context(payload, { dataset: 'demo' })), false);
    await assert.rejects(updateRates(context(payload, { dataset: 'demo' })));
    assert.deepEqual(calls, []);
  });

  it('stores both rates once a day, even when the service date is older', async () => {
    assert.equal(await updateRatesIfDue(context(payload)), true);
    assert.equal(await updateRatesIfDue(context(payload)), false);
    assert.deepEqual(calls, [RATE_API_URL]);
    assert.deepEqual(await stored(), [{ q: 'TWD', d: '2026-12-24', r: 0.21 }, { q: 'USD', d: '2026-12-24', r: 0.0066 }]);
  });

  it('keeps the stored rates when the fetch fails or the answer is unusable', async () => {
    const before = await stored();
    const next = { now: '2026-12-26T03:00:00Z' };
    await assert.rejects(updateRatesIfDue(context(payload, { ...next, status: 500 })), /HTTP 500/);
    await assert.rejects(updateRatesIfDue(context({ ...payload, rates: { TWD: 0.3 } }, next)), /INVALID_RATE/);
    assert.deepEqual(await stored(), before);
  });
});
