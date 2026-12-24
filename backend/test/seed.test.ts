import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { demoPrints, demoSales, seedDemo, SeedRefused } from '../src/cli/seed-demo.ts';
import { addDays } from '../src/core/dates.ts';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './helpers/db.ts';

const NOW = new Date('2026-12-25T03:00:00Z');
const TODAY = '2026-12-25';

describe('demo data', () => {
  const sales = demoSales(TODAY);

  it('is repeatable and covers the cases the pages have to show', () => {
    assert.deepEqual(demoSales(TODAY), sales);
    assert.equal(demoPrints().length, 36);
    assert.ok(sales.length > 750 && sales.length < 1050, String(sales.length));
    assert.ok(sales.every((s) => s.soldOn <= TODAY));
    assert.ok(sales.some((s) => s.soldOn === TODAY) && sales.some((s) => s.soldOn === addDays(TODAY, -1)));
    assert.ok(sales.some((s) => s.soldOn < addDays(TODAY, -730)));
    for (const grade of ['10+', '8.5', '7.5']) assert.ok(sales.some((s) => s.grade === grade), grade);
    const sold = new Set(sales.map((s) => s.print));
    assert.ok(sold.size < 36, 'some cards have never been sold');
    const recent = new Set(sales.filter((s) => s.soldOn >= addDays(TODAY, -179)).map((s) => s.print));
    assert.ok(recent.size < sold.size, 'some cards have only old sales');
  });

  it('uses only invented set codes', () => {
    assert.ok(demoPrints().every((p) => /^DEMO[2-7]-JP\d{3}$/.test(p.cardNumber)));
  });
});

describe('seeding a database', { skip: !TEST_DATABASE_URL }, () => {
  let db: TestDatabase;
  before(async () => { db = await createTestDatabase(); });
  after(async () => { await db?.drop(); });

  const count = async (table: string): Promise<number> =>
    (await db.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;

  it('refuses unless the site is a demo site', async () => {
    await assert.rejects(seedDemo(db.pool, 'real', NOW), SeedRefused);
    assert.equal(await count('sales'), 0);
  });

  it('can be run again', async () => {
    const first = await seedDemo(db.pool, 'demo', NOW);
    assert.deepEqual(await seedDemo(db.pool, 'demo', NOW), first);
    assert.equal(await count('card_prints'), first.cards);
    assert.equal(await count('sales'), first.sales);
    assert.equal(await count('sales WHERE NOT is_demo'), 0);
    assert.equal(await count(`exchange_rates WHERE source = 'demo'`), 6);
  });

  it('leaves a database with real sales untouched', async () => {
    await db.pool.query(
      `INSERT INTO sales (card_print_id, grading_company, grade, platform_id, listing_id, url, price_jpy, sold_on, is_demo)
       SELECT min(id), 'PSA', '10', 'demo_market', 'real-1', 'https://example.com/r', 1, $1, false FROM card_prints`,
      [TODAY],
    );
    const before = await count('sales');
    await assert.rejects(seedDemo(db.pool, 'demo', NOW), SeedRefused);
    assert.equal(await count('sales'), before);
  });
});
