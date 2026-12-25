import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { addDays } from '../src/core/dates.ts';
import type { Dataset } from '../src/core/dataset.ts';
import type { AppContext } from '../src/http/context.ts';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './helpers/db.ts';

const NOW = new Date('2026-12-25T03:00:00Z');
const TODAY = '2026-12-25';
const day = (ago: number): string => addDays(TODAY, -ago);

it('public code never names the table that holds unconfirmed pictures', async () => {
  const dir = new URL('../src/public/', import.meta.url);
  for (const file of await readdir(dir)) {
    assert.doesNotMatch(await readFile(new URL(file, dir), 'utf8'), /(?<!public_)card_images/, file);
  }
});

describe('public endpoints', { skip: !TEST_DATABASE_URL }, () => {
  let db: TestDatabase;
  const apps: FastifyInstance[] = [];
  const contexts: AppContext[] = [];
  let demo: FastifyInstance;
  let real: FastifyInstance;
  /** Card ids by a short label. */
  const card: Record<string, string> = {};
  let listing = 0;

  async function sale(
    label: string, gradeCode: string, ago: number, price: number, isDemo = true, linkStatus = 'unknown',
  ): Promise<string> {
    const [company, grade] = gradeCode.split(' ');
    listing++;
    const { rows } = await db.pool.query<{ id: string }>(
      `INSERT INTO sales (card_print_id, grading_company, grade, platform_id, listing_id, url, price_jpy, sold_on,
                          is_demo, link_status, link_checked_at)
       VALUES ($1, $2, $3, 'demo_market', $4, 'https://example.com/x', $5, $6, $7, $8,
               CASE WHEN $8 = 'unknown' THEN NULL ELSE now() END) RETURNING id`,
      [card[label], company, grade, `t${listing}`, price, day(ago), isDemo, linkStatus],
    );
    return rows[0]!.id;
  }

  async function addCard(label: string, era: number, number: string, rarity: string, zh: string | null): Promise<void> {
    await db.pool.query(
      `INSERT INTO sets (game, code, era) VALUES ('yugioh', $1, $2) ON CONFLICT DO NOTHING`,
      [number.split('-')[0], era],
    );
    const { rows } = await db.pool.query<{ id: string }>(
      `INSERT INTO card_prints (set_id, game, card_number, rarity)
       SELECT id, 'yugioh', $2, $3 FROM sets WHERE code = $1 RETURNING id`,
      [number.split('-')[0], number, rarity],
    );
    card[label] = rows[0]!.id;
    if (zh !== null) {
      await db.pool.query(`INSERT INTO card_names VALUES ($1, 'zh-TW', $2)`, [card[label], zh]);
    }
  }

  async function start(dataset: Dataset): Promise<{ app: FastifyInstance; ctx: AppContext }> {
    const ctx: AppContext = {
      config: loadConfig({ DATASET: dataset, DATABASE_URL: db.url }),
      pool: db.pool,
      adminPool: db.pool,
      now: () => NOW,
      fetch: () => Promise.reject(new Error('no network in tests')),
      invalidateCatalogue: () => {},
    };
    const app = await buildApp(ctx);
    apps.push(app);
    contexts.push(ctx);
    return { app, ctx };
  }

  const invalidate = (): void => contexts.forEach((c) => c.invalidateCatalogue());

  async function get(url: string, app = demo): Promise<{ status: number; body: any; data: any }> {
    const res = await app.inject({ url: `/api/v1${url}` });
    const body = res.json();
    return { status: res.statusCode, body, data: body.data };
  }

  before(async () => {
    db = await createTestDatabase();
    await db.pool.query(`INSERT INTO platforms (id, name) VALUES ('demo_market', 'Demo Market')`);
    await addCard('a', 2, 'DEMO2-JP001', 'relief', '測試甲龍');
    await addCard('a2', 2, 'DEMO2-JP001', 'holographic', '測試甲龍');
    await addCard('b', 3, 'DEMO3-JP002', 'holographic', '測試乙獸');
    await addCard('none', 4, 'DEMO4-JP003', 'relief', null);
    await db.pool.query(`INSERT INTO card_aliases (card_print_id, alias, alias_normalized) VALUES ($1, '甲王', '甲王')`, [card.a]);

    // a, PSA 10: a rise (100 -> 200), one unusually high price and one tie on a day.
    for (const ago of [40, 41, 42]) await sale('a', 'PSA 10', ago, 100);
    for (const ago of [1, 2, 2, 3, 4]) await sale('a', 'PSA 10', ago, 200);
    await sale('a', 'PSA 10', 5, 2000, true, 'dead');
    await sale('a', 'ARS 10+', 200, 500);
    // b: a fall.
    for (const ago of [31, 32, 33]) await sale('b', 'ARS 10', ago, 1000);
    for (const ago of [6, 7, 8]) await sale('b', 'ARS 10', ago, 500);
    await sale('b', 'PSA 7', 9, 70);
    // Must not appear on a demo site: a real sale and a future one.
    await sale('a', 'PSA 10', 0, 999999, false);
    await sale('none', 'PSA 9', 1, 888888, false);
    await sale('a', 'PSA 10', -1, 777777);

    await db.pool.query(
      `INSERT INTO exchange_rates (quote_currency, rate_date, rate, source) VALUES
         ('TWD', $1, 0.2, 'demo'), ('USD', $1, 0.0065, 'demo'),
         ('TWD', $2, 0.21, 'exchangerate-api-open'), ('TWD', $3, 9, 'demo')`,
      [day(1), day(3), day(-2)],
    );
    demo = (await start('demo')).app;
    real = (await start('real')).app;
  });

  after(async () => {
    await Promise.all(apps.map((a) => a.close()));
    await db?.drop();
  });

  it('keeps demo and real apart everywhere', async () => {
    const d = (await get('/home')).body;
    assert.deepEqual(d.meta, { isDemo: true, today: TODAY });
    assert.ok(d.data.recentSales.every((r: any) => r.sale.isDemo && r.sale.priceJpy < 700000));
    const r = (await get('/home', real)).body;
    assert.equal(r.meta.isDemo, false);
    assert.deepEqual(r.data.recentSales.map((x: any) => x.sale.priceJpy), [999999, 888888]);
    assert.equal((await get(`/cards/${card.none}`)).data.hasSales, false);
    assert.equal((await get(`/cards/${card.none}`, real)).data.hasSales, true);
    assert.equal((await get('/cards?min=800000')).data.total, 0);
    assert.equal((await get('/cards?min=800000&grade=PSA-10', real)).data.total, 1);
  });

  it('home: newest sales, movers and most traded', async () => {
    const { data } = await get('/home');
    assert.equal(data.recentSales.length, 10);
    const keys = data.recentSales.map((r: any) => [r.sale.soldOn, Number(r.sale.id)]);
    assert.deepEqual(keys, keys.toSorted((a: any, b: any) => b[0].localeCompare(a[0]) || b[1] - a[1]));
    assert.deepEqual(data.movers.up.map((m: any) => [m.card.id, m.stats.grade, m.stats.change.pct]), [[card.a, 'PSA-10', 100]]);
    assert.deepEqual(data.movers.down.map((m: any) => [m.card.id, m.stats.change.pct]), [[card.b, -50]]);
    assert.deepEqual(data.mostTraded.items.map((i: any) => [i.card.id, i.count]), [[card.a, 6], [card.b, 4]]);
  });

  it('card: summary, other rarity and 404s', async () => {
    const { data } = await get(`/cards/${card.a}`);
    assert.deepEqual(data.card, {
      id: card.a, cardNumber: 'DEMO2-JP001', series: 2, rarity: 'relief',
      names: { 'zh-TW': '測試甲龍', ja: null, en: null }, plateGlyph: '測', image: null,
    });
    assert.deepEqual(data.otherRarities, [{ id: card.a2, rarity: 'holographic' }]);
    assert.equal((await get(`/cards/${card.none}`)).data.card.plateGlyph, null);
    for (const id of ['0', '-1', 'abc', '1.5', '01', '999999', '99999999999999999999']) {
      for (const path of ['', '/stats', '/sales?grade=PSA-10', '/chart?grade=PSA-10']) {
        const res = await get(`/cards/${id}${path}`);
        assert.deepEqual([res.status, res.body.error.code], [404, 'CARD_NOT_FOUND'], `${id}${path}`);
      }
    }
  });

  it('pictures appear only once permission is confirmed', async () => {
    await db.pool.query(`INSERT INTO card_images (card_print_id, storage_key, source) VALUES ($1, 'a/b.jpg', 'owner')`, [card.b]);
    invalidate();
    assert.equal((await get(`/cards/${card.b}`)).data.card.image, null);
    await db.pool.query(`UPDATE card_images SET permission_status = 'confirmed'`);
    invalidate();
    assert.deepEqual((await get(`/cards/${card.b}`)).data.card.image, { url: '/media/a/b.jpg', source: 'owner', sourceUrl: null });
  });

  it('stats: every grade ever sold, PSA first', async () => {
    const { data } = await get(`/cards/${card.a}/stats`);
    assert.equal(data.period, 180);
    assert.deepEqual(data.grades.map((g: any) => g.stats.grade), ['PSA-10', 'ARS-10plus']);
    const [psa, ars] = data.grades;
    assert.equal(psa.stats.count, 9);
    assert.equal(psa.stats.from, '2026-06-29');
    assert.equal(psa.stats.cardPrintId, undefined);
    assert.equal(psa.stats.outlierSaleIds.length, 4);
    assert.equal(psa.lastSale.soldOn, day(1));
    assert.equal(ars.stats.count, 0);
    assert.equal(ars.lastSale.priceJpy, 500);
    assert.equal((await get(`/cards/${card.a}/stats?period=all`)).data.grades[1].stats.from, null);
  });

  it('marks an approximate sale date wherever a sale date is given', async () => {
    const id = (await db.pool.query(
      `UPDATE sales SET sold_on_approx = true WHERE id = (SELECT id FROM sales WHERE card_print_id = $1
         AND grading_company = 'ARS' AND is_demo) RETURNING id`, [card.a])).rows[0].id;
    invalidate();
    const sales = (await get(`/cards/${card.a}/sales?grade=ARS-10plus&period=all`)).data;
    assert.deepEqual(sales.items.map((i: any) => [i.sale.id, i.sale.soldOnApprox]), [[id, true]]);
    const [psa, ars] = (await get(`/cards/${card.a}/stats?period=all`)).data.grades;
    assert.deepEqual([psa.stats.latest.soldOnApprox, psa.lastSale.soldOnApprox], [false, false]);
    assert.deepEqual([ars.stats.latest.soldOnApprox, ars.lastSale.soldOnApprox], [true, true]);
    const chart = (await get(`/cards/${card.a}/chart?grade=ARS-10plus&period=all`)).data;
    assert.equal(chart.series[0].points[0].soldOnApprox, true);
    const list = (await get('/cards?grade=ARS-10plus')).data;
    assert.equal(list.items[0].cells[0].latest.soldOnApprox, true);
    assert.ok((await get('/home')).data.recentSales.every((r: any) => r.sale.soldOnApprox === false));
  });

  it('sales: cursor pages cover every row once, also when a sale arrives in between', async () => {
    const url = `/cards/${card.a}/sales?grade=PSA-10&limit=3`;
    const first = (await get(url)).data;
    assert.equal(first.total, 9);
    const seen = first.items.map((i: any) => i.sale.id);
    const added = await sale('a', 'PSA 10', 0, 200);
    let cursor = first.nextCursor;
    while (cursor) {
      const page = (await get(`${url}&cursor=${cursor}`)).data;
      seen.push(...page.items.map((i: any) => i.sale.id));
      cursor = page.nextCursor;
    }
    assert.equal(seen.length, 9);
    assert.equal(new Set(seen).size, 9);
    assert.ok(!seen.includes(added));
    await db.pool.query('DELETE FROM sales WHERE id = $1', [added]);

    // Judged over the whole period: the old 100s are low and 2000 is high against a median of 200.
    const all = (await get(`/cards/${card.a}/sales?grade=PSA-10`)).data.items;
    assert.deepEqual(
      all.filter((i: any) => i.outlier).map((i: any) => [i.sale.priceJpy, i.outlier]),
      [[2000, 'high'], [100, 'low'], [100, 'low'], [100, 'low']],
    );
    assert.equal(all.find((i: any) => i.outlier === 'high').sale.linkStatus, 'dead');
    // A page of one still carries the mark.
    const marked = (await get(`/cards/${card.a}/sales?grade=PSA-10&limit=6`)).data.items;
    assert.equal(marked.filter((i: any) => i.outlier === 'high').length, 1);

    // A cursor of another grade or period starts over.
    for (const other of [`grade=ARS-10plus&period=all`, `grade=PSA-10&period=7`]) {
      const fresh = (await get(`/cards/${card.a}/sales?${other}`)).data;
      assert.deepEqual((await get(`/cards/${card.a}/sales?${other}&cursor=${first.nextCursor}`)).data, fresh);
    }
  });

  it('bad parameters are 400, never 500', async () => {
    const bad = [
      '/sales', '/sales?grade=ARS-10+', '/sales?grade=PSA-10&grade=PSA-9', '/sales?grade=PSA-10&period=8',
      '/sales?grade=PSA-10&limit=0', '/sales?grade=PSA-10&limit=51', '/sales?grade=PSA-10&limit=1&limit=2',
      '/sales?grade=PSA-10&cursor=', '/sales?grade=PSA-10&cursor=abc', '/sales?grade=PSA-10&cursor=a&cursor=b',
      `/sales?grade=PSA-10&cursor=${Buffer.from('2026-13-40|1|PSA-10|180').toString('base64url')}`,
      '/stats?period=7&period=7', '/chart', '/chart?grade=PSA-10&compare=PSA-9', '/chart?grade=PSA-10&compare=',
      '/chart?grade=PSA-10&compare=ARS-10&compare=ARS-9',
    ];
    for (const path of bad) {
      const res = await get(`/cards/${card.a}${path}`);
      assert.deepEqual([res.status, res.body.error?.code], [400, 'INVALID_PARAMETER'], path);
    }
    for (const path of ['/search/suggestions?q=a&q=b', `/search/suggestions?q=${'a'.repeat(101)}`]) {
      assert.equal((await get(path)).status, 400, path);
    }
  });

  it('chart: points oldest first, one unit for both series', async () => {
    const { data } = await get(`/cards/${card.a}/chart?grade=PSA-10&compare=ARS-10plus&period=all`);
    assert.equal(data.from, day(200));
    assert.equal(data.to, TODAY);
    assert.equal(data.lineUnit, 'month');
    assert.deepEqual(data.series.map((s: any) => [s.grade, s.points.length]), [['PSA-10', 9], ['ARS-10plus', 1]]);
    const dates = data.series[0].points.map((p: any) => p.soldOn);
    assert.deepEqual(dates, dates.toSorted());
    assert.equal(data.series[0].points.at(-1).platform.id, 'demo_market');
    assert.equal((await get(`/cards/${card.a}/chart?grade=PSA-10&period=7`)).data.lineUnit, null);
  });

  it('cards: filters, sorting, dropped parameters and the hint', async () => {
    const { data } = await get('/cards');
    assert.equal(data.total, 4);
    assert.deepEqual(data.columns, ['PSA-10', 'ARS-10plus', 'ARS-10']);
    assert.deepEqual(data.items.map((i: any) => i.card.id), [card.a, card.b, card.a2, card.none]);
    assert.deepEqual(data.items[0].cells[0], {
      grade: 'PSA-10', latest: data.items[0].cells[0].latest, count180: 9, lowSample: false,
    });
    assert.equal(data.items[0].count180, 9);
    assert.deepEqual((await get('/cards?sort=price-asc&series=2,3,9')).data.droppedParams,
      [{ param: 'series', value: '9', reason: 'INVALID_VALUE' }]);
    const repeated = await get('/cards?page=1&page=2&q=%');
    assert.equal(repeated.status, 200);
    assert.deepEqual(repeated.data.droppedParams.map((d: any) => d.reason).toSorted(), ['MALFORMED_ENCODING', 'REPEATED']);
    assert.equal((await get('/cards?q=%E7%94%B2%E7%8E%8B')).data.total, 1);
    const none = (await get(`/cards?q=${encodeURIComponent('沒有的卡 PSA10')}`)).data;
    assert.deepEqual([none.total, none.pageCount, none.suggestedQuery], [0, 0, '沒有的卡']);
    assert.deepEqual((await get('/cards/count?company=ARS')).data, { total: 2 });
    assert.deepEqual((await get('/cards?page=2')).data.items, []);
  });

  it('suggestions: nickname first, ranges, short queries empty', async () => {
    const { data } = await get(`/search/suggestions?q=${encodeURIComponent('甲王')}`);
    assert.equal(data.total, 1);
    assert.deepEqual(data.items[0].matches[0], { field: 'alias', locale: null, text: '甲王', kind: 'exact', ranges: [[0, 2]] });
    assert.deepEqual((await get('/search/suggestions?q=d')).data, { total: 0, items: [] });
    assert.deepEqual((await get('/search/suggestions')).data, { total: 0, items: [] });
  });

  it('rates: latest up to today, demo rates hidden from a real site', async () => {
    const d = (await get('/rates')).data;
    assert.deepEqual(d.rates.TWD, { rate: 0.2, date: day(1), ageDays: 1, isDemo: true });
    assert.equal(d.attribution.url, 'https://www.exchangerate-api.com');
    const r = (await get('/rates', real)).data;
    assert.deepEqual(r.rates, { TWD: { rate: 0.21, date: day(3), ageDays: 3, isDemo: false }, USD: null });
  });

  it('answers a URL that cannot be decoded in the documented error shape', async () => {
    for (const url of ['/cards/%ZZ', '/cards/%E0%A4%A', '/%']) {
      const res = await get(url);
      assert.deepEqual([res.status, res.body], [400, {
        error: { code: 'INVALID_PARAMETER', message: 'Malformed request', details: [] },
      }], url);
    }
  });
});
