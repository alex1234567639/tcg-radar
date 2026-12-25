import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { MAX_CSV_BYTES } from '../src/admin/imports.ts';
import { buildApp } from '../src/app.ts';
import { createPool } from '../src/db/pool.ts';
import type { AppContext } from '../src/http/context.ts';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './helpers/db.ts';

const ORIGIN = 'https://radar.example';
const BASE = '/api/v1/admin';
const HEAD = 'card_number,rarity,series,name_zh,name_ja,name_en,aliases,plate_glyph,other_rarities';
const SALES_HEAD = 'sold_on,price_jpy,platform,listing_id,url,title,card_number,rarity,grading_company,grade';

describe('admin card catalogue', { skip: !TEST_DATABASE_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let db: TestDatabase;
  let app: FastifyInstance;
  let ctx: AppContext;
  let session: { cookie: string; csrf: string };
  const role = `tcg_test_cards_${randomBytes(6).toString('hex')}`;
  let adminPool: ReturnType<typeof createPool>;

  before(async () => {
    db = await createTestDatabase();
    await db.pool.query(`INSERT INTO platforms (id, name) VALUES ('demo_market', 'Demo')`);
    // As a role holding only what the README grants.
    const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    const block = /```sql\n(CREATE ROLE tcg_public[\s\S]*?)```/.exec(readme)![1]!;
    await db.pool.query(block.replaceAll('tcg_public', `${role}_pub`).replaceAll('tcg_admin', role));
    const url = new URL(db.url);
    url.searchParams.set('options', `-c role=${role}`);
    adminPool = createPool(url.href);
    ctx = {
      config: {
        dataset: 'demo', databaseUrl: db.url, adminDatabaseUrl: url.href, host: '127.0.0.1', port: 0,
        publicOrigin: ORIGIN, trustProxy: ['loopback'],
        adminAuth: { clientId: 'client', clientSecret: 'secret', allowedGithubId: '42' },
      },
      pool: db.pool,
      adminPool,
      now: () => new Date('2026-12-25T03:00:00Z'),
      fetch: (async (input: string | URL | Request) =>
        String(input).endsWith('/access_token')
          ? Response.json({ access_token: 't' })
          : Response.json({ id: 42, login: 'owner' })) as typeof fetch,
      invalidateCatalogue: () => {},
    };
  });

  after(async () => {
    await app.close();
    await adminPool.end();
    await db.pool.query(`DROP OWNED BY ${role}, ${role}_pub; DROP ROLE ${role}; DROP ROLE ${role}_pub;`);
    await db.drop();
  });

  beforeEach(async () => {
    await app?.close();
    await db.pool.query('TRUNCATE sales, review_queue, import_batches, card_prints, sets, admin_audit_log CASCADE');
    app = await buildApp({ ...ctx });
    const login = await app.inject({ url: `${BASE}/auth/login` });
    const state = new URL(login.headers.location as string).searchParams.get('state')!;
    const stateCookie = login.cookies.find((c) => c.name === 'tcg_admin_oauth_state')!.value;
    const done = await app.inject({
      url: `${BASE}/auth/callback?code=c&state=${state}`, cookies: { tcg_admin_oauth_state: stateCookie },
    });
    const cookie = done.cookies.find((c) => c.name === 'tcg_admin_session')!.value;
    const me = await app.inject({ url: `${BASE}/me`, cookies: { tcg_admin_session: cookie } });
    session = { cookie, csrf: me.json().data.csrfToken };
  });

  const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: InjectOptions['payload'],
    headers: Record<string, string> = {}) =>
    app.inject({
      method,
      url: BASE + path,
      cookies: { tcg_admin_session: session.cookie },
      headers: { origin: ORIGIN, 'x-csrf-token': session.csrf, ...headers },
      ...(payload === undefined ? {} : { payload }),
    });
  const get = (path: string) => send('GET', path);
  const publicData = async (path: string) => (await app.inject({ url: `/api/v1${path}` })).json().data;

  const card = (overrides: Record<string, unknown> = {}) => ({
    cardNumber: 'DEMO-JP001', series: 6, rarity: 'relief',
    names: { 'zh-TW': '示範龍', ja: null, en: null },
    aliases: [], plateGlyphOverride: null, otherRarities: 'unknown', ...overrides,
  });

  async function create(overrides: Record<string, unknown> = {}) {
    const response = await send('POST', '/cards', card(overrides));
    assert.equal(response.statusCode, 201, response.body);
    return response.json().data;
  }

  function upload(path: string, csv: string | Buffer, fields: Record<string, string> = {}) {
    const parts = Object.entries(fields).map(
      ([k, v]) => `--B\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
    );
    const payload = Buffer.concat([
      Buffer.from(`${parts.join('')}--B\r\nContent-Disposition: form-data; name="file"; filename="卡.csv"\r\n` +
        'Content-Type: text/csv\r\n\r\n'),
      Buffer.from(csv),
      Buffer.from('\r\n--B--\r\n'),
    ]);
    return send('POST', path, payload, { 'content-type': 'multipart/form-data; boundary=B' });
  }
  const checkCards = (rows: readonly string[]) =>
    upload('/cards/imports', [HEAD, ...rows].join('\n'), { dryRun: 'true' });
  /** Without fields: checks first, then imports with the hash, as the admin page does. */
  async function importCards(rows: readonly string[], fields?: Record<string, string>) {
    const csv = [HEAD, ...rows].join('\n');
    if (fields) return upload('/cards/imports', csv, fields);
    const checked = await checkCards(rows);
    if (checked.statusCode !== 200) return checked;
    return upload('/cards/imports', csv, { planHash: checked.json().data.planHash });
  }

  /** A PUT of a card as it was just loaded. */
  const put = async (id: string, overrides: Record<string, unknown> = {}) => {
    const { version } = (await get(`/cards/${id}`)).json().data;
    return send('PUT', `/cards/${id}`, card({ version, ...overrides }));
  };

  const count = async (table: string): Promise<number> =>
    (await db.pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
  const audits = async () =>
    (await db.pool.query('SELECT action, target FROM admin_audit_log ORDER BY id')).rows
      .map((r) => `${r.action} ${r.target}`);

  let listing = 0;
  const addSale = (cardId: string, isDemo = true) =>
    send('POST', '/sales', {
      cardId, grade: 'PSA-10', soldOn: '2026-12-23', priceJpy: 1000, platformId: 'demo_market',
      listingId: `l${++listing}`, url: 'https://example.com/1', title: null, isDemo,
    });

  it('denies without a session or CSRF token', async () => {
    for (const [method, url] of [['GET', '/cards'], ['GET', '/cards/1'], ['POST', '/cards'], ['PUT', '/cards/1'],
      ['DELETE', '/cards/1'], ['POST', '/cards/imports']] as const) {
      assert.equal((await app.inject({ method, url: BASE + url })).statusCode, 401, `${method} ${url}`);
    }
    const { id } = await create();
    for (const [method, url] of [['POST', '/cards'], ['PUT', `/cards/${id}`], ['DELETE', `/cards/${id}`],
      ['POST', '/cards/imports']] as const) {
      const response = await send(method, url, undefined, { 'x-csrf-token': 'wrong' });
      assert.equal(response.statusCode, 403, `${method} ${url}`);
    }
    assert.equal(await count('card_prints'), 1);
  });

  it('creates a card that sales, reviews and public pages then know', async () => {
    const csv = [SALES_HEAD,
      '2026-12-20,1000,demo_market,s1,https://example.com/1,,DEMO-JP001,relief,PSA,10',
      '2026-12-20,1000,demo_market,s2,https://example.com/2,PSA10 DEMO-JP001,,,,'].join('\n');
    const first = (await upload('/imports', csv, { isDemo: 'true' })).json().data;
    assert.deepEqual(first.rowErrors.map((e: any) => e.code), ['UNKNOWN_CARD']);
    assert.equal((await publicData('/cards')).total, 0);

    const made = await create({ cardNumber: 'ｄｅｍｏ－ｊｐ００１', aliases: ['小龍'] });
    assert.deepEqual({ ...made, id: '' }, {
      id: '', cardNumber: 'DEMO-JP001', setCode: 'DEMO', series: 6, rarity: 'relief',
      names: { 'zh-TW': '示範龍', ja: null, en: null }, aliases: ['小龍'], plateGlyph: '示',
      plateGlyphOverride: null, otherRarities: 'unknown', image: null, saleCount: 0, version: made.version,
    });
    assert.deepEqual((await audits()).at(-1), `card.create card:${made.id} DEMO-JP001 relief`);
    assert.equal((await publicData('/cards')).items[0].card.id, made.id);
    assert.equal((await publicData('/search/suggestions?q=小龍')).items[0].card.id, made.id);
    const reviews = (await get('/reviews')).json().data.items;
    assert.equal(reviews[0].candidates[0].id, made.id);
    const second = (await upload('/imports', csv, { isDemo: 'true' })).json().data;
    assert.equal(second.acceptedRows, 1);
    assert.equal((await get(`/cards/${made.id}`)).json().data.saleCount, 1);
  });

  it('refuses the same card twice, with or without JP', async () => {
    const { id } = await create({ cardNumber: 'DEMO-01' });
    for (const cardNumber of ['DEMO-01', 'DEMO-JP01']) {
      const response = await send('POST', '/cards', card({ cardNumber }));
      assert.equal(response.statusCode, 409, response.body);
      assert.deepEqual([response.json().error.code, response.json().error.details],
        ['DUPLICATE_CARD', [{ cardId: id }]]);
    }
    const other = await create({ cardNumber: 'DEMO-02' });
    assert.equal((await put(other.id, { cardNumber: 'DEMO-JP01' })).statusCode, 409);
    // Its own number is not a duplicate.
    assert.equal((await put(other.id, { cardNumber: 'DEMO-02' })).statusCode, 200);
  });

  it('keeps otherRarities at exist when both rarities are listed', async () => {
    const relief = await create({ otherRarities: 'none' });
    const refused = await send('POST', '/cards', card({ rarity: 'holographic', otherRarities: 'none' }));
    assert.equal(refused.statusCode, 422);
    assert.deepEqual(refused.json().error.details,
      [{ field: 'otherRarities', code: 'OTHER_RARITY_EXISTS', value: 'none' }]);
    const holo = await create({ rarity: 'holographic', otherRarities: 'unknown' });
    assert.equal(holo.otherRarities, 'exist');
    assert.equal((await get(`/cards/${relief.id}`)).json().data.otherRarities, 'exist');
    assert.equal((await put(relief.id, { otherRarities: 'none' })).statusCode, 422);
    // The one left behind keeps its value.
    assert.equal((await send('DELETE', `/cards/${holo.id}`)).statusCode, 204);
    assert.equal((await get(`/cards/${relief.id}`)).json().data.otherRarities, 'exist');
    assert.equal((await put(relief.id, { otherRarities: 'none' })).statusCode, 200);
  });

  it('asks before changing the series of the other rarity or moving sales, and names every reason', async () => {
    const a = await create({ cardNumber: 'DEMO-JP001' });
    const twin = await create({ cardNumber: 'DEMO-JP003', rarity: 'holographic' });
    const b = await create({ cardNumber: 'DEMO-JP002' });
    assert.equal((await addSale(a.id)).statusCode, 201);
    assert.equal((await addSale(a.id, false)).statusCode, 201);
    const series = { code: 'CHANGES_TWIN_SERIES', cardNumber: 'DEMO-JP003', rarity: 'holographic', fromSeries: 6, toSeries: 5 };
    const moves = { code: 'MOVES_SALES', saleCount: 2 };
    const before = (await audits()).length;
    const change = (confirm?: unknown) =>
      put(a.id, { series: 5, cardNumber: 'DEMO-JP003', confirm });
    for (const confirm of [undefined, [], [moves], [series], [series, { ...moves, saleCount: 1 }],
      [{ ...series, fromSeries: 4 }, moves], [series, moves, moves], [series, { ...moves, extra: 1 }]]) {
      const response = await change(confirm);
      assert.equal(response.statusCode, 409, response.body);
      assert.deepEqual([response.json().error.code, response.json().error.details],
        ['CONFIRMATION_REQUIRED', [series, moves]]);
    }
    for (const confirm of [['MOVES_SALES'], [{ code: 'OTHER' }], [{}], [[moves]], [null], 'MOVES_SALES', null, [1], { a: 1 }]) {
      const response = await change(confirm);
      assert.equal(response.statusCode, 422, JSON.stringify(confirm));
      assert.equal(response.json().error.details[0].field, 'confirm');
    }
    assert.equal((await audits()).length, before);
    const seriesOf = async (id: string) => (await get(`/cards/${id}`)).json().data.series;
    assert.equal(await seriesOf(twin.id), 6);

    const done = await change([moves, series]);
    assert.equal(done.statusCode, 200, done.body);
    assert.deepEqual([done.json().data.cardNumber, done.json().data.saleCount, done.json().data.series], ['DEMO-JP003', 2, 5]);
    assert.deepEqual([await seriesOf(twin.id), await seriesOf(b.id)], [5, 6]);

    // Adding the other rarity under another series needs the same confirmation.
    const added = await send('POST', '/cards', card({ cardNumber: 'DEMO-JP002', rarity: 'holographic', series: 7 }));
    assert.deepEqual(added.json().error.details,
      [{ ...series, cardNumber: 'DEMO-JP002', rarity: 'relief', fromSeries: 6, toSeries: 7 }]);
    await create({ cardNumber: 'DEMO-JP002', rarity: 'holographic', series: 7, confirm: added.json().error.details });
    assert.equal(await seriesOf(b.id), 7);
  });

  it('lets cards of one set belong to different series', async () => {
    const old = await create({ cardNumber: 'DEMO-J02', series: 3 });
    const late = await create({ cardNumber: 'DEMO-JP003', series: 4 });
    assert.deepEqual([old.setCode, old.series, late.setCode, late.series], ['DEMO', 3, 'DEMO', 4]);
    assert.equal((await put(late.id, { cardNumber: 'DEMO-JP003', series: 5 })).statusCode, 200);
    assert.equal((await get(`/cards/${old.id}`)).json().data.series, 3);
    const found = async (series: number) => (await publicData(`/cards?series=${series}`)).total;
    assert.deepEqual([await found(3), await found(4), await found(5)], [1, 0, 1]);
  });

  it('lets an emptied set or a lone card take a new series', async () => {
    const a = await create();
    assert.equal((await put(a.id, { series: 3 })).statusCode, 200);
    // Renumbered into another set: the empty one stays behind.
    assert.equal((await put(a.id, { cardNumber: 'MOCK-JP001', series: 3 })).statusCode, 200);
    const b = await create({ series: 4 });
    assert.equal(b.series, 4);
    await send('DELETE', `/cards/${b.id}`);
    const done = (await importCards(['DEMO-JP009,relief,2,示範,,,,,'])).json().data;
    assert.deepEqual([done.createdRows, done.errorRows], [1, 0], JSON.stringify(done.rowErrors));
    assert.equal((await db.pool.query(`SELECT era FROM card_prints WHERE card_number = 'DEMO-JP009'`)).rows[0].era, 2);
  });

  it('replaces the whole card and keeps unchanged nicknames', async () => {
    const made = await create({ aliases: ['保留', '刪除'], plateGlyphOverride: '龍', names: { 'zh-TW': '示範龍', ja: 'デモ', en: 'Demo' } });
    await db.pool.query(`UPDATE card_aliases SET locale = 'zh-TW' WHERE alias = '保留'`);
    const kept = (await db.pool.query(`SELECT id FROM card_aliases WHERE alias = '保留'`)).rows[0].id;
    const response = await put(made.id, {
      aliases: ['保留', '新增 abc'], names: { 'zh-TW': null, ja: 'デモ2', en: null }, otherRarities: 'none',
    });
    assert.equal(response.statusCode, 200, response.body);
    const data = response.json().data;
    assert.deepEqual(data.names, { 'zh-TW': null, ja: 'デモ2', en: null });
    assert.deepEqual([data.aliases, data.plateGlyph, data.plateGlyphOverride, data.otherRarities],
      [['保留', '新增 abc'], null, null, 'none']);
    const rows = (await db.pool.query('SELECT id, locale, alias_normalized FROM card_aliases ORDER BY id')).rows;
    assert.deepEqual(rows.map((r) => r.alias_normalized), ['保留', '新增 ABC']);
    assert.deepEqual([rows[0].id, rows[0].locale], [kept, 'zh-TW']);
    assert.equal((await audits()).at(-1), `card.update card:${made.id} DEMO-JP001 relief`);
    assert.equal((await publicData(`/cards/${made.id}`)).card.names.ja, 'デモ2');
  });

  it('deletes only cards without sales', async () => {
    const made = await create({ aliases: ['示'] });
    await db.pool.query(`INSERT INTO card_images (card_print_id, storage_key, source) VALUES ($1, 'a.webp', 'demo')`,
      [made.id]);
    await addSale(made.id, false);
    const refused = await send('DELETE', `/cards/${made.id}`);
    assert.equal(refused.statusCode, 409);
    assert.deepEqual([refused.json().error.code, refused.json().error.details], ['CARD_HAS_SALES', [{ saleCount: 1 }]]);
    await db.pool.query('DELETE FROM sales');
    assert.equal((await publicData('/cards')).total, 1);
    const done = await send('DELETE', `/cards/${made.id}`);
    assert.equal(done.statusCode, 204, done.body);
    assert.equal((await publicData('/cards')).total, 0);
    for (const table of ['card_prints', 'card_names', 'card_aliases', 'card_images']) {
      assert.equal(await count(table), 0, table);
    }
    assert.equal((await audits()).at(-1), `card.delete card:${made.id} DEMO-JP001 relief`);
    assert.equal((await send('DELETE', `/cards/${made.id}`)).statusCode, 404);
  });

  it('never answers 500 when a sale and a deletion arrive together', async () => {
    for (let i = 0; i < 10; i++) {
      const { id } = await create({ cardNumber: `DEMO-JP1${String(i).padStart(2, '0')}` });
      const [sale, deleted] = await Promise.all([addSale(id), send('DELETE', `/cards/${id}`)]);
      assert.ok(
        (sale.statusCode === 201 && deleted.statusCode === 409) || (sale.statusCode === 422 && deleted.statusCode === 204),
        `${sale.statusCode} ${deleted.statusCode} ${sale.body} ${deleted.body}`,
      );
    }
  });

  it('answers a sale added outside the lock with 409, not 500', async () => {
    const { id } = await create();
    const writer = await db.pool.connect();
    try {
      await writer.query('BEGIN');
      await writer.query(
        `INSERT INTO sales (card_print_id, grading_company, grade, platform_id, listing_id, url, price_jpy, sold_on, is_demo)
         VALUES ($1, 'PSA', '10', 'demo_market', 'outside', 'https://example.com', 1, '2026-12-20', true)`, [id]);
      const pending = send('DELETE', `/cards/${id}`);
      const waiting = pending.then((r) => r);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await writer.query('COMMIT');
      const response = await waiting;
      assert.equal(response.statusCode, 409, response.body);
      assert.equal(response.json().error.code, 'CARD_HAS_SALES');
    } finally {
      writer.release();
    }
  });

  it('refuses a save of a card that changed after it was loaded', async () => {
    const made = await create({ aliases: ['甲', '乙'] });
    const body = card({ aliases: ['甲', '乙'], version: made.version, names: { 'zh-TW': '我改的', ja: null, en: null } });
    for (const [version, code] of [[undefined, 'MISSING_VALUE'], [null, 'MISSING_VALUE'], [5, 'INVALID_VALUE']] as const) {
      const response = await send('PUT', `/cards/${made.id}`, { ...body, version });
      assert.equal(response.statusCode, 422, response.body);
      assert.deepEqual(response.json().error.details.map((d: any) => [d.field, d.code]), [['version', code]]);
    }
    // A CSV changes the card while it is being edited.
    await importCards(['DEMO-JP001,relief,,,デモ,,,,']);
    const audited = (await audits()).length;
    const refused = await send('PUT', `/cards/${made.id}`, body);
    assert.equal(refused.statusCode, 409, refused.body);
    const current = (await get(`/cards/${made.id}`)).json().data;
    assert.deepEqual([refused.json().error.code, refused.json().error.details], ['CARD_CHANGED', [{ card: current }]]);
    assert.notEqual(current.version, made.version);
    assert.deepEqual([current.names.ja, (await audits()).length], ['デモ', audited]);
    assert.equal((await send('PUT', `/cards/${made.id}`, { ...body, version: current.version })).statusCode, 200);

    // Sales are not content; the order of nicknames and the series are.
    const version = async () => (await get(`/cards/${made.id}`)).json().data.version;
    let last = await version();
    await addSale(made.id);
    assert.equal(await version(), last);
    await db.pool.query(`DELETE FROM card_aliases WHERE alias = '甲'`);
    await db.pool.query(`INSERT INTO card_aliases (card_print_id, alias, alias_normalized) VALUES ($1, '甲', '甲')`, [made.id]);
    assert.notEqual(await version(), last);
    last = await version();
    await db.pool.query('UPDATE card_prints SET era = 5');
    assert.notEqual(await version(), last);
  });

  it('does not accept a confirmation that no longer fits', async () => {
    const a = await create();
    const twin = await create({ rarity: 'holographic' });
    const asked = (await put(a.id, { series: 5 })).json().error.details;
    await db.pool.query('UPDATE card_prints SET era = 4 WHERE id = $1', [twin.id]);
    const again = await put(a.id, { series: 5, confirm: asked });
    assert.equal(again.statusCode, 409, again.body);
    assert.deepEqual(again.json().error.details, [{ ...asked[0], fromSeries: 4 }]);
    assert.equal((await get(`/cards/${a.id}`)).json().data.series, 6);
    assert.equal((await put(a.id, { series: 5, confirm: again.json().error.details })).statusCode, 200);
    // Nor one that is no longer needed at all.
    const stale = await put(a.id, { series: 5, confirm: again.json().error.details });
    assert.deepEqual([stale.statusCode, stale.json().error.details], [409, []]);
  });

  it('records which card was written, and what moved', async () => {
    const a = await create();
    const twin = await create({ cardNumber: 'DEMO-JP003' });
    await addSale(a.id);
    const to = { cardNumber: 'DEMO-JP003', rarity: 'holographic', series: 5 };
    const asked = (await put(a.id, to)).json().error.details;
    assert.equal((await put(a.id, { ...to, confirm: asked })).statusCode, 200);
    assert.equal((await audits()).at(-1),
      `card.update card:${a.id} DEMO-JP001 relief -> DEMO-JP003 holographic, sales moved: 1, series 6->5, card:${twin.id} DEMO-JP003 relief series 6->5`);
    const lone = await create({ cardNumber: 'MOCK-JP001' });
    await put(lone.id, { cardNumber: 'MOCK-JP001', series: 3 });
    assert.equal((await audits()).at(-1), `card.update card:${lone.id} MOCK-JP001 relief, series 6->3`);
  });

  it('imports only what was checked', async () => {
    const old = await create();
    const unrelated = await create({ cardNumber: 'MOCK-JP001' });
    const rows = ['DEMO-JP001,relief,,,デモ,,,,', 'DEMO-JP002,relief,,示範二,,,,,'];
    const csv = [HEAD, ...rows].join('\n');
    const hash = async () => (await checkCards(rows)).json().data.planHash as string;
    const run = (planHash: string) => upload('/cards/imports', csv, { planHash });
    for (const fields of [{}, { dryRun: 'false' }, { planHash: '' }] as Record<string, string>[]) {
      const response = await upload('/cards/imports', csv, fields);
      assert.equal(response.statusCode, 422, response.body);
      assert.deepEqual(response.json().error.details, [{ field: 'planHash', code: 'MISSING_VALUE', value: null }]);
    }
    assert.equal((await run('x'.repeat(101))).json().error.details[0].code, 'TRUNCATED_VALUE');

    const refused = async (planHash: string) => {
      const state = async () => [await count('card_prints'), (await audits()).length,
        (await get(`/cards/${old.id}`)).json().data];
      const before = await state();
      const response = await run(planHash);
      assert.equal(response.statusCode, 409, response.body);
      assert.equal(response.json().error.code, 'PLAN_CHANGED');
      assert.deepEqual(await state(), before);
    };
    // The same field was edited, then a field the file leaves alone on a card it changes.
    let checked = await hash();
    await put(old.id, { names: { 'zh-TW': '示範龍', ja: '手動', en: null } });
    await refused(checked);
    checked = await hash();
    await put(old.id, { names: { 'zh-TW': '示範龍', ja: '手動', en: 'Manual' } });
    await refused(checked);
    // A card the file adds was made by hand.
    checked = await hash();
    await create({ cardNumber: 'DEMO-JP002', names: { 'zh-TW': '示範二', ja: null, en: null } });
    await refused(checked);
    // Another file.
    await refused((await checkCards([rows[0]!])).json().data.planHash);

    checked = await hash();
    await put(unrelated.id, { cardNumber: 'MOCK-JP001', aliases: ['無關'] });
    await create({ cardNumber: 'MOCK-JP002' });
    const done = await run(checked);
    assert.equal(done.statusCode, 200, done.body);
    assert.equal(done.json().data.planHash, checked);
  });

  it('keeps sale imports and reviews in step with renamed and deleted cards', async () => {
    const made = await create();
    const sales = (n: number, cardNumber: string) => upload('/imports',
      [SALES_HEAD, `2026-12-20,1000,demo_market,r${n},https://example.com/${n},,${cardNumber},relief,PSA,10`].join('\n'),
      { isDemo: 'true' });
    await upload('/imports',
      [SALES_HEAD, '2026-12-20,1000,demo_market,q1,https://example.com/q,PSA10 DEMO-JP001,,,,'].join('\n'),
      { isDemo: 'true' });
    await put(made.id, { cardNumber: 'DEMO-JP009' });
    assert.deepEqual((await sales(1, 'DEMO-JP001')).json().data.rowErrors.map((e: any) => e.code), ['UNKNOWN_CARD']);
    assert.equal((await send('DELETE', `/cards/${made.id}`)).statusCode, 204);
    assert.deepEqual((await sales(2, 'DEMO-JP009')).json().data.rowErrors.map((e: any) => e.code), ['UNKNOWN_CARD']);
    const review = (await get('/reviews')).json().data.items[0];
    assert.deepEqual(review.candidates, []);
    const approved = await send('POST', `/reviews/${review.id}/approve`, { cardId: made.id, grade: 'PSA-10' });
    assert.equal(approved.statusCode, 422, approved.body);
    assert.equal(approved.json().error.details[0].code, 'UNKNOWN_CARD');
  });

  it('lists, searches and filters', async () => {
    const holo = await create({ rarity: 'holographic', otherRarities: 'exist' });
    const relief = await create({ otherRarities: 'exist' });
    const other = await create({
      cardNumber: 'MOCK-JP001', series: 2, names: { 'zh-TW': null, ja: 'モック', en: 'Mock' }, aliases: ['假卡'],
    });
    const ids = async (query: string) => {
      const response = await get(`/cards${query}`);
      assert.equal(response.statusCode, 200, response.body);
      return response.json().data.items.map((c: any) => c.id);
    };
    assert.deepEqual(await ids(''), [relief.id, holo.id, other.id]);
    assert.deepEqual(await ids('?series=2'), [other.id]);
    assert.deepEqual(await ids('?series=2,6&rarity=holographic'), [holo.id]);
    assert.deepEqual(await ids('?missing=zh-TW'), [other.id]);
    assert.deepEqual(await ids('?missing=ja'), [relief.id, holo.id]);
    assert.deepEqual(await ids('?missing=otherRarities'), [other.id]);
    assert.deepEqual(await ids('?q=假卡'), [other.id]);
    assert.deepEqual(await ids('?q=もっく'), [other.id]);
    assert.deepEqual(await ids('?q=-'), []);
    // As in the public search, sales decide between equal matches.
    await addSale(holo.id);
    assert.deepEqual(await ids('?q=示範'), [holo.id, relief.id]);
    const page = (await get('/cards?page=2')).json().data;
    assert.deepEqual([page.total, page.page, page.pageSize, page.pageCount, page.items], [3, 2, 50, 1, []]);
    for (const query of ['?series=8', '?rarity=x', '?missing=x', '?page=0', '?page=1e3', '?page=99999999999',
      '?q=a&q=b', `?q=${'a'.repeat(101)}`, '?series=2&series=3']) {
      assert.equal((await get(`/cards${query}`)).statusCode, 400, query);
    }
  });

  it('answers bad input with 4xx, never 500', async () => {
    const { id } = await create();
    for (const path of ['/cards/999999', '/cards/abc', '/cards/%00', '/cards/99999999999999999999', '/cards/imports']) {
      assert.equal((await get(path)).statusCode, 404, path);
      assert.equal((await send('DELETE', path)).statusCode, 404, path);
      assert.equal((await send('PUT', path, card({ cardNumber: 'DEMO-JP050', version: 'x' }))).statusCode, 404, path);
    }
    const empty = await send('POST', '/cards', {});
    assert.equal(empty.statusCode, 422);
    assert.deepEqual(empty.json().error.details.map((d: any) => d.field).sort(), [
      'aliases', 'cardNumber', 'names.en', 'names.ja', 'names.zh-TW', 'otherRarities', 'plateGlyphOverride',
      'rarity', 'series',
    ]);
    const deep = `${'['.repeat(100000)}${']'.repeat(100000)}`;
    const json = { 'content-type': 'application/json' };
    for (const bad of [
      { cardNumber: 'DEMO-JP\0' }, { cardNumber: 'DEMO-EN001' }, { cardNumber: 5 }, { cardNumber: 'x'.repeat(100000) },
      { series: 1e300 }, { series: 6.5 }, { series: '6' }, { rarity: ['relief'] }, { names: 'x' }, { names: [] },
      { names: { 'zh-TW': 'a\0', ja: null, en: null } }, { names: { 'zh-TW': '\ud800', ja: null, en: null } },
      { names: { 'zh-TW': 'a'.repeat(201), ja: null, en: null } }, { names: { 'zh-TW': ' ', ja: null, en: null } },
      { aliases: 'x' }, { aliases: [{}] }, { aliases: ['a\0'] }, { aliases: ['\udc00'] },
      { plateGlyphOverride: '兩字' }, { plateGlyphOverride: {} }, { otherRarities: 'maybe' }, { confirm: [[[]]] },
    ]) {
      for (const response of [await send('POST', '/cards', card(bad)), await put(id, bad)]) {
        assert.equal(response.statusCode, 422, `${JSON.stringify(bad).slice(0, 80)} ${response.body.slice(0, 200)}`);
      }
    }
    for (const field of ['cardNumber', 'series', 'names', 'aliases', 'confirm', 'plateGlyphOverride']) {
      const payload = JSON.stringify(card({ [field]: '#' })).replace('"#"', deep);
      const response = await send('POST', '/cards', payload, json);
      assert.equal(response.statusCode, 422, `${field} ${response.body.slice(0, 200)}`);
    }
    for (const payload of ['{', 'null', '[]', '"x"']) {
      assert.equal((await send('POST', '/cards', payload, json)).statusCode, 400, payload);
    }
    assert.equal(await count('card_prints'), 1);
  });

  it('checks a card CSV without writing, then imports it', async () => {
    const old = await create({ aliases: ['舊'], otherRarities: 'none' });
    const rows = [
      'DEMO-JP001,relief,,,デモ,,,,',
      'DEMO-JP001,holographic,,示範龍,,,雷|龍,,',
      'MOCK-JP001,relief,3,模擬,,,,,',
      'DEMO-JP001,holographic,4,模擬二,,,,,',
      'MOCK-JP003,relief,,模擬三,,,,,',
      'DEMO-JP001,relief,,,,x,,,',
      'bad,relief,6,x,,,,,',
    ];
    const audited = (await audits()).length;
    const dry = await importCards(rows, { dryRun: 'true' });
    assert.equal(dry.statusCode, 200, dry.body);
    const data = dry.json().data;
    const pick = (d: any) =>
      [d.totalRows, d.createdRows, d.updatedRows, d.unchangedRows, d.errorRows];
    assert.deepEqual(pick(data), [7, 3, 1, 0, 3], JSON.stringify(data.rowErrors));
    assert.deepEqual(data.rowErrors.map((e: any) => `${e.line}:${e.code}`),
      ['5:DUPLICATE_CARD', '7:DUPLICATE_CARD', '8:INVALID_CARD_NUMBER']);
    assert.deepEqual(data.changes.map((c: any) => c.field).sort(), ['names.ja', 'otherRarities']);
    assert.deepEqual([data.fileName, data.dryRun, data.mixedSets], ['卡.csv', true, []]);
    assert.deepEqual([await count('card_prints'), await count('sets'), (await audits()).length], [1, 1, audited]);

    const done = (await importCards(rows)).json().data;
    assert.deepEqual(pick(done), pick(data));
    assert.equal(await count('card_prints'), 4);
    const updated = (await get(`/cards/${old.id}`)).json().data;
    assert.deepEqual([updated.names['zh-TW'], updated.names.ja, updated.aliases, updated.otherRarities],
      ['示範龍', 'デモ', ['舊'], 'exist']);
    const holo = (await get('/cards?rarity=holographic')).json().data.items[0];
    assert.deepEqual([holo.aliases, holo.series, holo.otherRarities], [['雷', '龍'], 6, 'exist']);
    assert.equal((await audits()).at(-1), 'card.import cards created:3 updated:1 errors:3');
    assert.equal((await publicData('/cards')).total, 4);

    const again = (await importCards(rows)).json().data;
    assert.deepEqual(pick(again), [7, 0, 0, 4, 3]);
  });

  it('marks the other rarity of an existing card that no row names', async () => {
    const old = await create({ otherRarities: 'none' });
    const done = (await importCards(['DEMO-JP001,holographic,6,示範,,,,,'])).json().data;
    assert.deepEqual([done.createdRows, done.updatedRows, done.changes.length], [1, 0, 1]);
    assert.equal((await get(`/cards/${old.id}`)).json().data.otherRarities, 'exist');
  });

  it('refuses unreadable files and unknown fields', async () => {
    const row = 'DEMO-JP001,relief,6,示範,,,,,';
    assert.equal((await upload('/cards/imports', '', { dryRun: 'true' })).json().error.details[0].code, 'EMPTY_FILE');
    assert.equal((await upload('/cards/imports', 'a,b\n1,2', { dryRun: 'true' })).json().error.details[0].code, 'MISSING_COLUMN');
    // "卡號,稀有度" in Big5.
    const big5 = Buffer.from('a564b8b92cb550a6b3abd70a', 'hex');
    for (const path of ['/cards/imports', '/imports']) {
      const response = await upload(path, big5, path === '/imports' ? { isDemo: 'true' } : { dryRun: 'true' });
      assert.deepEqual(response.json().error.details, [{ line: 1, code: 'INVALID_ENCODING', column: null }], path);
    }
    assert.equal((await importCards([row], { isDemo: 'true' })).json().error.details[0].code, 'UNKNOWN_FIELD');
    assert.equal((await importCards([row], { dryRun: 'yes' })).statusCode, 422);
    assert.equal((await upload('/cards/imports', Buffer.alloc(MAX_CSV_BYTES + 1, 'a'))).statusCode, 413);
    assert.equal((await send('POST', '/cards/imports', { a: 1 })).statusCode, 400);
    const junk = await importCards(['DEMO-JP001,relief,99999999999999999999,\0,,,,,', 'a"b', 'DEMO-JP002,relief,6,\x01,,,,,']);
    assert.equal(junk.statusCode, 200, junk.body);
    assert.equal(junk.json().data.errorRows, 3);
    assert.equal(await count('card_prints'), 0);
  });

  it('imports thousands of cards in seconds', async () => {
    const rows = Array.from({ length: 5000 }, (_, i) => {
      const set = `D${String.fromCharCode(65 + Math.floor(i / 500))}`;
      return `${set}-JP${String(i % 500).padStart(3, '0')},relief,${2 + Math.floor(i / 1000)},示範${i},デモ${i},Demo ${i},甲${i}|乙${i},,`;
    });
    let start = performance.now();
    const made = (await importCards(rows)).json().data;
    const createMs = performance.now() - start;
    assert.deepEqual([made.createdRows, made.errorRows], [5000, 0], JSON.stringify(made.rowErrors.slice(0, 3)));
    start = performance.now();
    const changed = (await importCards(rows.map((r) => r.replace(/デモ/, 'テスト')))).json().data;
    const updateMs = performance.now() - start;
    assert.deepEqual([changed.updatedRows, changed.changes.length], [5000, 1000]);
    assert.equal(await count('card_names'), 15000);
    assert.equal(await count('card_aliases'), 10000);
    console.log(`5000 cards: create ${Math.round(createMs)} ms, update ${Math.round(updateMs)} ms`);
    assert.ok(createMs < 20_000 && updateMs < 20_000);
  });
});
