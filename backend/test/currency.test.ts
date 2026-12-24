import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { convertJpy, findRate, parseRatePayload } from '../src/core/currency.ts';
import type { ExchangeRate } from '../src/core/currency.ts';

describe('convertJpy', () => {
  it('rounds half up to whole units', () => {
    assert.equal(convertJpy(198000, 0.0065), 1287); // the example in DESIGN.md
    assert.equal(convertJpy(41800, 0.2), 8360);
    assert.equal(convertJpy(5, 0.5), 3); // 2.5
    assert.equal(convertJpy(9, 0.05), 0); // 0.45
  });
  it('refuses unusable input', () => {
    for (const rate of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(() => convertJpy(100, rate), RangeError);
    for (const price of [0, 1.5, Number.NaN]) assert.throws(() => convertJpy(price, 0.2), RangeError);
  });
});

describe('findRate', () => {
  const rate = (rateDate: string, value: number, extra: Partial<ExchangeRate> = {}): ExchangeRate =>
    ({ quote: 'TWD', rateDate, rate: value, source: 'test', ...extra });
  const rates = [rate('2026-02-27', 0.21), rate('2026-03-05', 0.23), rate('2026-02-20', 0.2), rate('2026-02-28', 0.0065, { quote: 'USD' })];
  const find = (on: string, list = rates, dataset: 'demo' | 'real' = 'real') => findRate(list, { quote: 'TWD', on, dataset });

  it('takes the latest on or before the date and says how old it is', () => {
    // 27 February to 2 March 2026 is 3 days: 28, 1, 2.
    assert.deepEqual(find('2026-03-02'), { ...rate('2026-02-27', 0.21), ageDays: 3, isDemo: false });
    assert.equal(find('2026-03-05')?.ageDays, 0);
    assert.equal(find('2026-02-19'), null);
  });
  it('keeps demo rates away from real prices', () => {
    const list = [...rates, rate('2026-03-01', 0.5, { source: 'demo' })];
    assert.equal(find('2026-03-02', list)?.rate, 0.21);
    assert.deepEqual([find('2026-03-02', list, 'demo')?.rate, find('2026-03-02', list, 'demo')?.isDemo], [0.5, true]);
  });
  it('refuses a stored rate that cannot be used', () => {
    assert.throws(() => find('2026-03-02', [rate('2026-03-01', 0)]), RangeError);
  });
});

describe('parseRatePayload', () => {
  const now = new Date('2026-03-01T12:00:00Z');
  const time = 1772323201; // 2026-03-01T00:00:01Z
  const body = (extra: Record<string, unknown> = {}) => ({
    result: 'success', base_code: 'JPY', time_last_update_unix: time, rates: { JPY: 1, TWD: 0.2, USD: 0.0065, EUR: 0.006 }, ...extra,
  });
  const error = (payload: unknown) => {
    const r = parseRatePayload(payload, now);
    return r.ok ? null : [r.error, r.currency];
  };

  it('reads both currencies', () => {
    const r = parseRatePayload(body(), now);
    assert.ok(r.ok);
    assert.equal(r.updatedAt.toISOString(), '2026-03-01T00:00:01.000Z');
    assert.deepEqual(r.rates.map((x) => [x.quote, x.rateDate, x.rate]), [['TWD', '2026-03-01', 0.2], ['USD', '2026-03-01', 0.0065]]);
  });
  it('dates the rate in Tokyo', () => {
    const r = parseRatePayload(body({ time_last_update_unix: time + 15 * 3600 }), now); // 15:00:01 UTC
    assert.equal(r.ok && r.rates[0]?.rateDate, '2026-03-02');
  });
  it('refuses the whole answer for one bad rate', () => {
    for (const bad of [undefined, null, 0, -0.2, '0.2', Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.deepEqual(error(body({ rates: { TWD: bad, USD: 0.0065 } })), ['INVALID_RATE', 'TWD'], String(bad));
      assert.deepEqual(error(body({ rates: { TWD: 0.2, USD: bad } })), ['INVALID_RATE', 'USD'], String(bad));
    }
    assert.deepEqual(error(body({ rates: Object.create({ TWD: 1, USD: 1 }) })), ['INVALID_RATE', 'TWD']);
  });
  it('refuses other shapes', () => {
    for (const p of [null, undefined, 'x', 1, []]) assert.deepEqual(error(p), ['NOT_AN_OBJECT', null]);
    assert.deepEqual(error(body({ result: 'error' })), ['RESULT_NOT_SUCCESS', null]);
    assert.deepEqual(error(body({ base_code: 'USD' })), ['WRONG_BASE', null]);
    assert.deepEqual(error(body({ rates: null })), ['RATES_MISSING', null]);
    for (const t of [undefined, '1772323201', 0, 1.5, time * 1000, time + 3 * 86400]) {
      assert.deepEqual(error(body({ time_last_update_unix: t })), ['INVALID_TIME', null], String(t));
    }
  });
});
