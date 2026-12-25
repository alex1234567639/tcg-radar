import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import type { AppContext } from '../src/http/context.ts';
import { createPool } from '../src/db/pool.ts';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './helpers/db.ts';

const ORIGIN = 'https://radar.example';
const ADMIN = '4242';
const BASE = '/api/v1/admin';
const TOKEN = 'sales-test-token';

describe('sales on file', { skip: !TEST_DATABASE_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let db: TestDatabase;
  let app: FastifyInstance;
  let adminPool: ReturnType<typeof createPool>;
  let invalidated = 0;
  let cardId = '';
  let otherId = '';
  let csrf = '';
  const role = `tcg_test_sales_${randomBytes(6).toString('hex')}`;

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
    otherId = (await db.pool.query("SELECT id FROM card_prints WHERE card_number = 'TDGS-JP041'")).rows[0].id;
    await db.pool.query("INSERT INTO platforms (id, name) VALUES ('closing', 'Closing')");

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

  const send = (method: 'POST' | 'PUT' | 'DELETE', path: string, payload?: object, headers: Record<string, string> = {}) =>
    app.inject({
      method, url: BASE + path, cookies: { tcg_admin_session: TOKEN },
      headers: { origin: ORIGIN, 'x-csrf-token': csrf, ...headers },
      ...(payload && { payload }),
    });
  const get = async (path: string) => (await app.inject({ url: BASE + path, cookies: { tcg_admin_session: TOKEN } })).json();
  const read = async (id: string) => (await get(`/sales/${id}`)).data;
  const audits = async (): Promise<string[]> =>
    (await db.pool.query('SELECT action, target FROM admin_audit_log ORDER BY id')).rows.map((r) => `${r.action} ${r.target}`);

  beforeEach(() => db.pool.query('TRUNCATE sales, review_queue, admin_audit_log, import_batches RESTART IDENTITY CASCADE'));

  let listing = 0;
  async function create(over: Record<string, unknown> = {}) {
    const n = ++listing;
    const made = await send('POST', '/sales', {
      cardId, grade: 'PSA-10', soldOn: '2026-12-20', soldOnApprox: true, priceJpy: 1000, platformId: 'yahoo_auction',
      listingId: `x${n}`, url: `https://example.com/x${n}`, title: `架空の標題 ${n}`, isDemo: true, ...over,
    });
    assert.equal(made.statusCode, 201, made.body);
    return read(made.json().data.id);
  }
  /** What the edit page sends for a sale it has read. */
  const bodyOf = (sale: any, over: Record<string, unknown> = {}) => ({
    cardId: sale.cardId, grade: sale.grade, soldOn: sale.soldOn, soldOnApprox: sale.soldOnApprox, priceJpy: sale.priceJpy,
    platformId: sale.platform.id, listingId: sale.listingId, url: sale.url, title: sale.title, linkStatus: sale.linkStatus,
    version: sale.version, ...over,
  });
  const put = (sale: any, over?: Record<string, unknown>) => send('PUT', `/sales/${sale.id}`, bodyOf(sale, over));
  const remove = (sale: any, version = sale.version) => send('DELETE', `/sales/${sale.id}?version=${version}`);
  const pasted = async (sale: any) => (await send('POST', '/pastes/preview', {
    rows: [{ platformId: sale.platform.id, listingId: sale.listingId, title: 'x PSA10', priceJpy: 1, soldOn: null, soldOnApprox: false }],
  })).json().data.items[0].state;

  it('needs a session, and a CSRF token to write', async () => {
    const sale = await create();
    for (const [method, url] of [['GET', '/sales'], ['GET', `/sales/${sale.id}`], ['PUT', `/sales/${sale.id}`], ['DELETE', `/sales/${sale.id}`]] as const) {
      assert.equal((await app.inject({ method, url: BASE + url })).statusCode, 401, `${method} ${url}`);
    }
    for (const method of ['PUT', 'DELETE'] as const) {
      assert.equal((await send(method, `/sales/${sale.id}?version=${sale.version}`, bodyOf(sale), { 'x-csrf-token': 'x' })).statusCode, 403);
    }
    assert.deepEqual(await read(sale.id), sale);
  });

  it('lists the newest first, with what tells one sale from another', async () => {
    const old = await create({ soldOn: '2026-01-02' });
    const a = await create({ priceJpy: 5000 });
    const b = await create({ cardId: otherId, isDemo: false });
    const { data } = await get('/sales');
    assert.deepEqual([data.items.map((s: any) => s.id), data.total, data.page, data.pageCount], [[b.id, a.id, old.id], 3, 1, 1]);
    const { version, createdAt, ...rest } = data.items[1];
    assert.match(version, /^[0-9a-f]{64}$/);
    assert.match(createdAt, /Z$/);
    assert.deepEqual(rest, {
      id: a.id, cardId, grade: 'PSA-10', priceJpy: 5000, soldOn: '2026-12-20', soldOnApprox: true,
      platform: { id: 'yahoo_auction', name: 'Yahoo!オークション' }, url: a.url, linkStatus: 'unknown', isDemo: true,
      card: {
        id: cardId, cardNumber: 'TDGS-JP040', series: 6, rarity: 'holographic',
        names: { 'zh-TW': null, ja: '架空の星屑竜', en: null }, plateGlyph: null, image: null,
      },
      listingId: a.listingId, title: a.title, importId: null, linkCheckedAt: null,
    });
  });

  it('finds and filters', async () => {
    const a = await create({ listingId: 'abc_1', title: '100% 本物' });
    const b = await create({ listingId: 'abcd1', cardId: otherId, platformId: 'snkrdunk', isDemo: false, title: null });
    await db.pool.query("INSERT INTO card_aliases (card_print_id, alias, alias_normalized) VALUES ($1, 'Ｋｅｉｔｏ', 'KEITO')", [otherId]);
    const ids = async (query: string) => (await get(`/sales?${query}`)).data.items.map((s: any) => s.id).sort();
    const q = (text: string) => ids(`q=${encodeURIComponent(text)}`);
    assert.deepEqual(await q('abc_'), [a.id]); // the underscore is a character, not a wildcard
    assert.deepEqual(await q('100%'), [a.id]);
    assert.deepEqual(await q('毛糸'), [b.id]);
    assert.deepEqual(await q('keito'), [b.id]);
    assert.deepEqual(await q('tdgs-jp04'), [a.id, b.id]);
    assert.deepEqual(await q(b.url), [b.id]);
    assert.deepEqual([await q(`#${b.id}`), await q('#999')], [[b.id], []]);
    assert.deepEqual(await q('\\'), []);
    assert.deepEqual(await ids(`cardId=${otherId}`), [b.id]);
    assert.deepEqual(await ids('platform=snkrdunk&isDemo=false'), [b.id]);
    assert.deepEqual(await ids('platform=snkrdunk&isDemo=true'), []);
    assert.equal((await put(a, { linkStatus: 'dead' })).statusCode, 200);
    assert.deepEqual([await ids('link=dead'), await ids('link=unknown')], [[a.id], [b.id]]);
    for (const bad of ['link=gone', 'isDemo=1', 'cardId=x', 'page=0', 'page=1.5', `q=${'a'.repeat(201)}`, 'q=a&q=b', 'platform=a&platform=b', 'q=%00']) {
      assert.equal((await get(`/sales?${bad}`)).error?.code, 'INVALID_PARAMETER', bad);
    }
    assert.deepEqual(await ids('page=2'), []);
  });

  it('turns pages', async () => {
    await db.pool.query(
      `INSERT INTO sales (card_print_id, grading_company, grade, platform_id, listing_id, url, price_jpy, sold_on, is_demo)
       SELECT $1, 'PSA', '10', 'mercari', 'm' || n, 'https://example.com/' || n, n, '2026-12-01', true FROM generate_series(1, 51) n`, [cardId]);
    const [one, two] = [(await get('/sales')).data, (await get('/sales?page=2')).data];
    assert.deepEqual([one.items.length, two.items.length, one.total, one.pageCount], [50, 1, 51, 2]);
    assert.equal(new Set([...one.items, ...two.items].map((s: any) => s.id)).size, 51);
  });

  it('replaces every field and records what changed', async () => {
    const sale = await create();
    const before = invalidated;
    const next = {
      cardId: otherId, grade: 'ARS-10plus', soldOn: '2026-12-21', soldOnApprox: false, priceJpy: 98000, platformId: 'mercari',
      listingId: 'm77', url: 'https://example.com/m77', title: null, linkStatus: 'dead',
    };
    const done = await put(sale, next);
    assert.equal(done.statusCode, 200, done.body);
    const now = done.json().data;
    assert.deepEqual(bodyOf(now, { version: undefined }), { ...next, version: undefined });
    assert.deepEqual([now.linkCheckedAt, now.isDemo, now.createdAt, invalidated], ['2026-12-25T03:00:00Z', true, sale.createdAt, before + 1]);
    assert.notEqual(now.version, sale.version);
    assert.deepEqual(await read(sale.id), now);
    assert.equal((await audits()).at(-1),
      `sale.update sale:${sale.id} card ${cardId} -> ${otherId}, grade PSA-10 -> ARS-10plus, soldOn 2026-12-20 -> 2026-12-21, ` +
      `soldOnApprox true -> false, priceJpy 1000 -> 98000, platform yahoo_auction -> mercari, listingId ${sale.listingId} -> m77, ` +
      `url ${sale.url} -> https://example.com/m77, title ${sale.title} -> -, link unknown -> dead`);
    // The public site follows.
    const page = (await app.inject(`/api/v1/cards/${otherId}/sales?grade=ARS-10plus`)).json().data.items;
    assert.deepEqual([page[0].sale.priceJpy, page[0].sale.linkStatus], [98000, 'dead']);

    // The time of the check stays while the finding does, and goes with it.
    await db.pool.query("UPDATE sales SET link_checked_at = '2026-12-01T00:00:00Z'");
    const kept = (await put(now, { priceJpy: 99000 })).json().data;
    assert.equal(kept.linkCheckedAt, '2026-12-01T00:00:00Z');
    assert.equal((await put(kept, { linkStatus: 'unknown' })).json().data.linkCheckedAt, null);
  });

  it('writes nothing when nothing changed', async () => {
    const sale = await create();
    const count = (await audits()).length;
    const same = await put(sale);
    assert.deepEqual([same.statusCode, same.json().data, (await audits()).length], [200, sale, count]);
  });

  it('refuses a change to a sale that is no longer what was read', async () => {
    const sale = await create();
    const now = (await put(sale, { priceJpy: 2000 })).json().data;
    for (const response of [await put(sale, { priceJpy: 3000 }), await remove(sale)]) {
      assert.equal(response.statusCode, 409, response.body);
      assert.deepEqual([response.json().error.code, response.json().error.details], ['SALE_CHANGED', [{ sale: now }]]);
    }
    assert.deepEqual(await read(sale.id), now);
  });

  it('lets only one of two changes through', async () => {
    const sale = await create();
    const codes = (await Promise.all([put(sale, { priceJpy: 2 }), put(sale, { priceJpy: 3 }), remove(sale)])).map((r) => r.statusCode);
    assert.equal(codes.filter((c) => c < 300).length, 1, String(codes));
  });

  it('names every field that is wrong', async () => {
    const sale = await create();
    const wrong = async (over: Record<string, unknown>) => {
      const response = await put(sale, over);
      assert.equal(response.statusCode, 422, response.body);
      return response.json().error.details.map((d: any) => `${d.field}:${d.code}`);
    };
    assert.deepEqual(await wrong({
      cardId: '999', grade: 'ARS-8.5', soldOn: '2026-12-26', priceJpy: 0, platformId: 'nowhere', listingId: 'a b', url: 'ftp://x',
      title: 'x'.repeat(1001), soldOnApprox: 'yes', linkStatus: 'gone', version: 5,
    }), [
      'cardId:UNKNOWN_CARD', 'grade:INVALID_GRADE', 'soldOn:FUTURE_DATE', 'priceJpy:INVALID_PRICE', 'platformId:UNKNOWN_PLATFORM',
      'listingId:INVALID_LISTING_ID', 'url:INVALID_URL', 'title:INVALID_ENCODING', 'soldOnApprox:INVALID_VALUE',
      'linkStatus:INVALID_VALUE', 'version:INVALID_VALUE',
    ]);
    // Left out, these would silently turn "about" into a certain date and lose the title.
    assert.deepEqual(await wrong({ soldOnApprox: undefined, title: undefined, linkStatus: undefined, version: undefined }),
      ['soldOnApprox:MISSING_VALUE', 'title:MISSING_VALUE', 'linkStatus:MISSING_VALUE', 'version:MISSING_VALUE']);
    assert.deepEqual(await read(sale.id), sale);
    for (const id of ['999', 'x', '0', '9'.repeat(30)]) {
      assert.equal((await send('PUT', `/sales/${id}`, bodyOf(sale))).json().error.code, 'SALE_NOT_FOUND', id);
      assert.equal((await send('DELETE', `/sales/${id}?version=x`)).json().error.code, 'SALE_NOT_FOUND', id);
    }
    assert.equal((await send('DELETE', `/sales/${sale.id}`)).statusCode, 422);
  });

  it('keeps one sale per listing', async () => {
    const a = await create();
    const b = await create();
    const taken = await put(b, { listingId: a.listingId });
    assert.deepEqual([taken.statusCode, taken.json().error.details[0].saleId], [409, a.id]);
    await db.pool.query(
      `INSERT INTO review_queue (is_demo, verdict, reasons, title, platform_id, listing_id, url, price_jpy, sold_on, parsed)
       VALUES (true, 'needs_review', '{LOT}', 't', 'mercari', 'm5', 'https://example.com/', 1, '2026-12-01', '{}')`);
    const waiting = await put(b, { platformId: 'mercari', listingId: 'm5' });
    assert.deepEqual([waiting.statusCode, waiting.json().error.details], [409, [{ reviewId: '1' }]]);
    assert.deepEqual(await read(b.id), b);
  });

  it('keeps a sale on a platform that was switched off, but moves none there', async () => {
    const a = await create({ platformId: 'closing' });
    const b = await create();
    await db.pool.query("UPDATE platforms SET is_active = false WHERE id = 'closing'");
    assert.equal((await put(a, { priceJpy: 5 })).statusCode, 200);
    assert.equal((await put(b, { platformId: 'closing' })).statusCode, 422);
    await db.pool.query("UPDATE platforms SET is_active = true WHERE id = 'closing'");
  });

  it('deletes a sale, and a paste does not bring it back', async () => {
    const sale = await create({ platformId: 'mercari', listingId: 'm42', title: null });
    const before = invalidated;
    assert.equal(await pasted(sale), 'recorded');
    assert.equal((await remove(sale)).statusCode, 204);
    assert.deepEqual([(await get(`/sales/${sale.id}`)).error.code, await pasted(sale), invalidated], ['SALE_NOT_FOUND', 'dismissed', before + 1]);
    assert.equal((await audits()).at(-1),
      `sale.delete sale:${sale.id} card:${cardId} TDGS-JP040 holographic PSA-10 mercari m42 JPY 1000 2026-12-20`);
    const [item] = (await get('/reviews?status=dismissed')).data.items;
    assert.deepEqual([item.reasons, item.title, item.listingId, item.priceJpy, item.soldOnApprox, item.parsed.cardPrintId, item.isDemo],
      [['DELETED_BY_OWNER'], 'TDGS-JP040', 'm42', 1000, true, cardId, true]);
    // On purpose it can still be entered.
    await create({ platformId: 'mercari', listingId: 'm42' });
  });

  it('deletes a sale that came out of a review, under its corrected listing', async () => {
    await db.pool.query(
      `INSERT INTO review_queue (is_demo, verdict, reasons, title, platform_id, listing_id, url, price_jpy, sold_on, parsed)
       VALUES (false, 'needs_review', '{CARD_NUMBER_NOT_FOUND}', '標題', 'mercari', 'm8', 'https://example.com/m8', 1, '2026-12-01', '{}')`);
    const approved = await send('POST', '/reviews/1/approve', { cardId, grade: 'PSA-9', note: '看過' });
    const sale = (await put(await read(approved.json().data.id), { listingId: 'm9', priceJpy: 7 })).json().data;
    assert.equal((await remove(sale)).statusCode, 204);
    const items = (await get('/reviews?status=dismissed')).data.items;
    assert.equal(items.length, 1);
    assert.deepEqual([items[0].id, items[0].saleId, items[0].listingId, items[0].priceJpy, items[0].reasons, items[0].note],
      ['1', null, 'm9', 7, ['CARD_NUMBER_NOT_FOUND', 'DELETED_BY_OWNER'], '看過']);
    assert.equal(await pasted(sale), 'dismissed');
  });

  it('frees the card for deletion', async () => {
    const sale = await create({ cardId: otherId });
    assert.equal((await send('DELETE', `/cards/${otherId}`)).json().error.code, 'CARD_HAS_SALES');
    await remove(sale);
    assert.equal((await send('DELETE', `/cards/${otherId}`)).statusCode, 204);
  });
});
