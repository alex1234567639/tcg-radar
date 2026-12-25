import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import type { AppContext } from '../src/http/context.ts';
import { createPool } from '../src/db/pool.ts';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './helpers/db.ts';

const ORIGIN = 'https://radar.example';
const ADMIN = '4242';
const BASE = '/api/v1/admin';
const TOKEN = 'paste-test-token';

describe('pasted sales', { skip: !TEST_DATABASE_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let db: TestDatabase;
  let app: FastifyInstance;
  let adminPool: ReturnType<typeof createPool>;
  let invalidated = 0;
  let cardId = '';
  let csrf = '';
  const role = `tcg_test_paste_${randomBytes(6).toString('hex')}`;

  before(async () => {
    db = await createTestDatabase();
    await db.pool.query(`
      INSERT INTO sets (game, code) VALUES ('yugioh', 'TDGS');
      INSERT INTO card_prints (set_id, game, card_number, rarity, era, other_rarities)
        SELECT id, game, 'TDGS-JP040', 'holographic', 6, 'none' FROM sets;
      INSERT INTO card_names SELECT id, 'ja', '架空の星屑竜' FROM card_prints;
      INSERT INTO card_prints (set_id, game, card_number, rarity, era, other_rarities)
        SELECT id, game, 'TDGS-JP041', 'holographic', 6, 'none' FROM sets;
      INSERT INTO card_names SELECT id, 'ja', '架空の毛糸大蛇' FROM card_prints WHERE card_number = 'TDGS-JP041';
    `);
    cardId = (await db.pool.query("SELECT id FROM card_prints WHERE card_number = 'TDGS-JP040'")).rows[0].id;

    // The role the README grants, so that the endpoints work without owning the tables.
    const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    const block = /```sql\n(CREATE ROLE tcg_public[\s\S]*?)```/.exec(readme)![1]!;
    await db.pool.query(block.replaceAll('tcg_public', `${role}_pub`).replaceAll('tcg_admin', role));
    const url = new URL(db.url);
    url.searchParams.set('options', `-c role=${role}`);
    adminPool = createPool(url.href);

    const ctx: AppContext = {
      config: {
        dataset: 'demo', databaseUrl: db.url, adminDatabaseUrl: url.href, host: '127.0.0.1', port: 0,
        publicOrigin: ORIGIN, trustProxy: ['loopback'],
        adminAuth: { clientId: 'client', clientSecret: 'client-secret', allowedGithubId: ADMIN },
      },
      pool: db.pool,
      adminPool,
      now: () => new Date('2026-12-25T03:00:00Z'),
      fetch: () => Promise.reject(new Error('no network in tests')),
      invalidateCatalogue: () => void invalidated++,
    };
    app = await buildApp(ctx);
    await db.pool.query(
      `INSERT INTO admin_sessions (token_hash, github_id, login, created_at, expires_at)
       VALUES (encode(sha256($1::bytea), 'hex'), $2, 'owner', '2026-12-25T00:00:00Z', '2026-12-31T00:00:00Z')`,
      [TOKEN, ADMIN],
    );
    const me = await app.inject({ url: `${BASE}/me`, cookies: { tcg_admin_session: TOKEN } });
    csrf = me.json().data.csrfToken;
  });

  after(async () => {
    await app.close();
    await adminPool.end();
    await db.pool.query(`DROP OWNED BY ${role}, ${role}_pub; DROP ROLE ${role}; DROP ROLE ${role}_pub;`);
    await db.drop();
  });

  const post = (path: string, payload: object | string, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: BASE + path,
      cookies: { tcg_admin_session: TOKEN },
      headers: { origin: ORIGIN, 'x-csrf-token': csrf, 'content-type': 'application/json', ...headers },
      payload,
    });
  const get = (path: string) => app.inject({ url: BASE + path, cookies: { tcg_admin_session: TOKEN } });

  let listing = 10_000_000_000;
  const row = (overrides: Record<string, unknown> = {}) => ({
    platformId: 'mercari', listingId: `m${++listing}`, title: 'PSA10 TDGS-JP040 架空の星屑竜',
    priceJpy: 198000, soldOn: '2026-12-23', soldOnApprox: false, ...overrides,
  });
  const chosen = (overrides: Record<string, unknown> = {}) => row({ cardId, grade: 'PSA-10', ...overrides });
  const body = (lists: { sales?: unknown[]; reviews?: unknown[]; dismissed?: unknown[] }) =>
    ({ isDemo: true, sales: [], reviews: [], dismissed: [], ...lists });
  const preview = async (rows: unknown[]) => {
    const response = await post('/pastes/preview', { rows });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().data.items;
  };
  const counts = async () => (await db.pool.query(
    `SELECT (SELECT count(*) FROM sales)::int AS sales, (SELECT count(*) FROM review_queue)::int AS reviews,
            (SELECT count(*) FROM import_batches)::int AS batches, (SELECT count(*) FROM admin_audit_log)::int AS audits`,
  )).rows[0];

  it('checks rows without writing anything', async () => {
    const before = await counts();
    const items = await preview([
      row(),
      row({ title: 'PSA10 架空の星屑竜', soldOn: null }),
      row({ platformId: 'yahoo_auction', listingId: 'x1234567890', title: 'PSA10相当 TDGS-JP040' }),
    ]);
    assert.deepEqual(
      [items[0].state, items[0].existingId, items[0].verdict, items[0].grade, items[0].cardId, items[0].matchedBy],
      ['new', null, 'accepted', 'PSA-10', cardId, 'number'],
    );
    assert.equal(items[0].candidates[0].id, cardId);
    assert.deepEqual([items[1].verdict, items[1].cardId, items[1].matchedBy], ['needs_review', null, 'name']);
    assert.deepEqual(items[1].candidates.map((c: any) => c.id), [cardId]);
    assert.equal(items[2].verdict, 'rejected');
    assert.deepEqual(await counts(), before);
  });

  it('holds back a title whose name and number are of different cards', async () => {
    const mismatch = row({ title: 'PSA10 TDGS-JP040 架空の毛糸大蛇' });
    const both = row({ title: 'PSA10 TDGS-JP040 架空の星屑竜 架空の毛糸大蛇' });
    const items = await preview([mismatch, both, row(), row({ title: 'PSA10 架空の星屑竜使い' })]);
    assert.deepEqual(items.map((i: any) => [i.verdict, i.reasons, i.cardId, i.doubtful]), [
      ['needs_review', ['CARD_NAME_MISMATCH'], null, true],
      ['needs_review', ['MULTIPLE_CARD_NAMES'], null, true],
      ['accepted', [], cardId, false],
      ['needs_review', ['CARD_NUMBER_NOT_FOUND'], null, true],
    ]);
    const { data } = (await post('/pastes', body({ reviews: [mismatch], dismissed: [both] }))).json();
    const stored = (await db.pool.query('SELECT verdict, reasons FROM review_queue WHERE import_batch_id = $1 ORDER BY id', [data.id])).rows;
    assert.deepEqual(stored.map((r) => [r.verdict, r.reasons]).sort(), [['needs_review', ['CARD_NAME_MISMATCH']], ['needs_review', ['MULTIPLE_CARD_NAMES']]]);
  });

  it('records all three lists at once, with the parser run on the server', async () => {
    const before = await counts();
    const calls = invalidated;
    const sale = chosen({ soldOnApprox: true, title: 'PSA10相当 架空' });
    const held = row({ verdict: 'rejected', reasons: ['LOT'] });
    const unsure = row({ title: 'PSA10 架空の星屑竜', soldOnApprox: true });
    const skipped = row({ platformId: 'snkrdunk', listingId: '123456-7890', title: 'PSA10相当 TDGS-JP040' });
    const response = await post('/pastes', body({ sales: [sale], reviews: [held, unsure], dismissed: [skipped] }));
    assert.equal(response.statusCode, 201, response.body);
    const data = response.json().data;
    assert.deepEqual(
      [data.source, data.fileName, data.totalRows, data.acceptedRows, data.reviewRows, data.rejectedRows, data.errorRows],
      ['paste', null, 4, 1, 2, 1, 0],
    );
    assert.equal(invalidated, calls + 1);
    assert.equal((await get(`/imports/${data.id}`)).json().data.source, 'paste');
    assert.equal((await counts()).audits, before.audits + 1);
    assert.equal(
      (await db.pool.query('SELECT action FROM admin_audit_log WHERE target = $1', [`import:${data.id}`])).rows[0].action,
      'paste.create',
    );

    const stored = (await db.pool.query('SELECT * FROM sales WHERE listing_id = $1', [sale.listingId])).rows[0];
    assert.deepEqual([stored.sold_on_approx, stored.url.includes(sale.listingId), stored.import_batch_id],
      [true, true, data.id]);
    const queue = (await get(`/reviews?importId=${data.id}`)).json().data.items;
    assert.deepEqual(queue.map((r: any) => [r.verdict, r.reasons.includes('HELD_BY_OWNER'), r.soldOnApprox]),
      [['needs_review', true, false], ['needs_review', false, true]]);
    const gone = (await get(`/reviews?importId=${data.id}&status=dismissed`)).json().data.items;
    assert.deepEqual([gone.length, gone[0].verdict, gone[0].status], [1, 'rejected', 'dismissed']);
    assert.ok(gone[0].resolvedAt);

    const items = await preview([sale, held, skipped].map(({ cardId: _, grade: __, verdict: ___, reasons: ____, ...r }: any) => r));
    assert.deepEqual(items.map((i: any) => i.state), ['recorded', 'pending', 'dismissed']);
    assert.equal(items[2].existingId, gone[0].id);

    const again = await post('/pastes', body({ sales: [chosen()], reviews: [held], dismissed: [skipped] }));
    assert.equal(again.statusCode, 409);
    assert.deepEqual(again.json().error.details.map((d: any) => [d.list, d.row, d.state]),
      [['reviews', 0, 'pending'], ['dismissed', 0, 'dismissed']]);
    assert.equal((await counts()).sales, before.sales + 1);

    // A dismissed listing can still be entered by hand.
    const manual = await post('/sales', {
      cardId, grade: 'PSA-10', soldOn: '2026-12-23', priceJpy: 5000, platformId: 'snkrdunk',
      listingId: skipped.listingId, url: 'https://example.com/1', isDemo: true,
    });
    assert.equal(manual.statusCode, 201, manual.body);
    assert.equal((await preview([{ ...skipped }]))[0].state, 'recorded');
  });

  it('lets only one of two identical requests through', async () => {
    const before = await counts();
    const payload = body({ sales: [chosen()], reviews: [row()] });
    const both = await Promise.all([post('/pastes', payload), post('/pastes', payload)]);
    assert.deepEqual(both.map((r) => r.statusCode).sort(), [201, 409]);
    assert.deepEqual(await counts(), {
      sales: before.sales + 1, reviews: before.reviews + 1, batches: before.batches + 1, audits: before.audits + 1,
    });
  });

  it('answers bad input with 4xx and writes nothing', async () => {
    const before = await counts();
    const bad = [
      { platformId: 'demo_market' }, { platformId: 5 }, { listingId: 'a b' }, { listingId: '../x' },
      { listingId: 'm'.repeat(5000) }, { title: '' }, { title: 'a\0' }, { title: '\ud800' }, { title: 'x'.repeat(1001) },
      { priceJpy: 0 }, { priceJpy: 1.5 }, { priceJpy: 1e12 }, { soldOn: '2026-12-26' },
      { soldOn: '2026-02-30' }, { soldOn: '1998-12-31' }, { soldOn: 5 }, { soldOnApprox: 'true' },
    ];
    for (const change of bad) {
      for (const response of [
        await post('/pastes/preview', { rows: [row(change)] }),
        await post('/pastes', body({ reviews: [row(change)] })),
      ]) {
        assert.equal(response.statusCode, 422, `${JSON.stringify(change)} ${response.body}`);
        assert.equal(response.json().error.details[0].row, 0);
      }
    }
    assert.equal((await post('/pastes/preview', { rows: [row({ soldOn: null, soldOnApprox: true })] })).statusCode, 422);

    // Only the check may leave the price unknown.
    assert.equal((await post('/pastes/preview', { rows: [row({ priceJpy: null })] })).statusCode, 200);
    assert.equal((await post('/pastes', body({ reviews: [row({ priceJpy: null })] }))).statusCode, 422);

    const twice = row();
    const cases: [object, string][] = [
      [body({ sales: [chosen(twice)], dismissed: [twice] }), 'DUPLICATE_LISTING'],
      [body({ reviews: [row({ soldOn: null })] }), 'MISSING_VALUE'],
      [body({ sales: [chosen({ cardId: '999999' })] }), 'UNKNOWN_CARD'],
      [body({ sales: [chosen({ cardId: '99999999999999999999' })] }), 'UNKNOWN_CARD'],
      [body({ sales: [chosen({ grade: 'PSA-9.5' })] }), 'INVALID_GRADE'],
      [body({ reviews: [null] }), 'INVALID_VALUE'],
      [body({}), 'MISSING_VALUE'],
      [body({ reviews: Array.from({ length: 501 }, () => row()) }), 'INVALID_VALUE'],
      [{ sales: [], reviews: [row()], dismissed: [] }, 'MISSING_VALUE'],
      [{ isDemo: true, sales: {}, reviews: [row()], dismissed: [] }, 'INVALID_VALUE'],
    ];
    for (const [payload, code] of cases) {
      const response = await post('/pastes', payload);
      assert.equal(response.statusCode, 422, response.body.slice(0, 300));
      assert.equal(response.json().error.details[0].code, code, response.body.slice(0, 300));
    }
    for (const rows of [[], 'x', Array.from({ length: 501 }, () => row())]) {
      assert.equal((await post('/pastes/preview', { rows })).statusCode, 422);
    }
    for (const payload of ['{', 'null', '[]', '{"__proto__":{"a":1}}']) {
      assert.equal((await post('/pastes', payload)).statusCode, 400, payload);
      assert.equal((await post('/pastes/preview', payload)).statusCode, 400, payload);
    }
    assert.equal((await post('/pastes', `"${'x'.repeat(5 * 1024 * 1024)}"`)).statusCode, 413);
    assert.equal((await post('/pastes', body({ reviews: [row()] }), { 'x-csrf-token': '' })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: `${BASE}/pastes/preview` })).statusCode, 401);
    assert.deepEqual(await counts(), before);
  });

  it('takes 500 rows of long titles', async () => {
    const rows = Array.from({ length: 500 }, () => row({ title: '架'.repeat(1000) }));
    assert.equal((await preview(rows)).length, 500);
    assert.equal((await post('/pastes', body({ reviews: rows }))).statusCode, 201);
  });
});
