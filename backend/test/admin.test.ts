import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Writable } from 'node:stream';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { MAX_CSV_BYTES } from '../src/admin/imports.ts';
import { buildApp } from '../src/app.ts';
import type { AppContext } from '../src/http/context.ts';
import { createPool } from '../src/db/pool.ts';
import { createTestDatabase, TEST_DATABASE_URL, type TestDatabase } from './helpers/db.ts';

const ORIGIN = 'https://radar.example';
const ADMIN = '4242';
const BASE = '/api/v1/admin';
const HEAD = 'sold_on,price_jpy,platform,listing_id,url,title,card_number,rarity,grading_company,grade';

describe('admin endpoints', { skip: !TEST_DATABASE_URL && 'TEST_DATABASE_URL is not set' }, () => {
  let db: TestDatabase;
  let app: FastifyInstance;
  let ctx: AppContext;
  let clock = new Date('2026-12-25T03:00:00Z');
  let githubUser: { id: number; login: string } = { id: Number(ADMIN), login: 'owner' };
  let invalidated = 0;
  let logs = '';
  let cardId = '';
  let secondCardId = '';
  let session: { cookie: string; csrf: string };
  const role = `tcg_test_admin_${randomBytes(6).toString('hex')}`;
  let adminPool: ReturnType<typeof createPool>;
  const requests: { url: string; init: RequestInit | undefined }[] = [];

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(input), init });
    if (String(input) === 'https://github.com/login/oauth/access_token') {
      return Response.json({ access_token: 'gho_secret_token' });
    }
    return Response.json(githubUser);
  }) as typeof fetch;

  async function build(overrides: Partial<AppContext['config']> = {}) {
    const context: AppContext = {
      ...ctx,
      config: { ...ctx.config, ...overrides },
    };
    return buildApp(context, {
      logger: { level: 'info', stream: new Writable({ write: (chunk, _e, done) => { logs += chunk; done(); } }) },
    });
  }

  before(async () => {
    db = await createTestDatabase();
    await db.pool.query(`
      INSERT INTO sets (game, code) VALUES ('yugioh', 'TDGS'), ('yugioh', 'SM');
      INSERT INTO card_prints (set_id, game, card_number, rarity, era, other_rarities)
        SELECT id, game, 'TDGS-JP040', 'holographic', 6, 'exist' FROM sets WHERE code = 'TDGS';
      INSERT INTO card_prints (set_id, game, card_number, rarity, era, other_rarities)
        SELECT id, game, 'SM-51', 'relief', 2, 'none' FROM sets WHERE code = 'SM';
      INSERT INTO card_names SELECT id, 'zh-TW', '星塵龍' FROM card_prints WHERE card_number = 'TDGS-JP040';
      INSERT INTO platforms (id, name) VALUES ('demo_market', 'Demo');
      INSERT INTO platforms (id, name, is_active) VALUES ('old_market', 'Old', false);
    `);
    const ids = await db.pool.query('SELECT id FROM card_prints ORDER BY id');
    [cardId, secondCardId] = ids.rows.map((r) => r.id);

    // Run as a role holding only what the README grants, so that the documented grants are tested.
    const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    const block = /```sql\n(CREATE ROLE tcg_public[\s\S]*?)```/.exec(readme)![1]!;
    const publicRole = `${role}_pub`;
    await db.pool.query(block.replaceAll('tcg_public', publicRole).replaceAll('tcg_admin', role));
    const url = new URL(db.url);
    url.searchParams.set('options', `-c role=${role}`);
    adminPool = createPool(url.href);

    ctx = {
      config: {
        dataset: 'demo', databaseUrl: db.url, adminDatabaseUrl: url.href, host: '127.0.0.1', port: 0,
        publicOrigin: ORIGIN, trustProxy: ['loopback'],
        adminAuth: { clientId: 'client', clientSecret: 'client-secret', allowedGithubId: ADMIN },
      },
      pool: db.pool,
      adminPool,
      now: () => clock,
      fetch: fakeFetch,
      invalidateCatalogue: () => void invalidated++,
    };
  });

  after(async () => {
    await adminPool.end();
    await db.pool.query(`DROP OWNED BY ${role}, ${role}_pub; DROP ROLE ${role}; DROP ROLE ${role}_pub;`);
    await db.drop();
  });

  // A fresh app each time, so that rate limits do not carry over.
  beforeEach(async () => {
    await app?.close();
    clock = new Date('2026-12-25T03:00:00Z');
    githubUser = { id: Number(ADMIN), login: 'owner' };
    app = await build();
    session = await signIn();
  });
  after(async () => { await app.close(); });

  async function startLogin(target = app) {
    const response = await target.inject({ url: `${BASE}/auth/login` });
    const location = new URL(response.headers.location as string);
    const cookie = response.cookies.find((c) => c.name === 'tcg_admin_oauth_state')!;
    return { response, location, state: location.searchParams.get('state')!, cookie };
  }

  const callback = (state: string, stateCookie: string, target = app) =>
    target.inject({
      url: `${BASE}/auth/callback?code=the-code&state=${state}`,
      cookies: { tcg_admin_oauth_state: stateCookie },
    });

  async function signIn() {
    const { state, cookie } = await startLogin();
    const response = await callback(state, cookie.value);
    const token = response.cookies.find((c) => c.name === 'tcg_admin_session')!.value;
    const me = await app.inject({ url: `${BASE}/me`, cookies: { tcg_admin_session: token } });
    return { cookie: token, csrf: me.json().data.csrfToken as string };
  }

  const get = (path: string) => app.inject({ url: BASE + path, cookies: { tcg_admin_session: session.cookie } });

  const post = (path: string, payload?: InjectOptions['payload'], headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: BASE + path,
      cookies: { tcg_admin_session: session.cookie },
      headers: { origin: ORIGIN, 'x-csrf-token': session.csrf, ...headers },
      ...(payload === undefined ? {} : { payload }),
    });

  let listing = 0;
  const sale = (overrides: Record<string, unknown> = {}) => ({
    cardId, grade: 'PSA-10', soldOn: '2026-12-23', priceJpy: 198000, platformId: 'demo_market',
    listingId: `m${++listing}`, url: 'https://example.com/1', title: null, isDemo: true, ...overrides,
  });

  function upload(csv: string | Buffer, fields: Record<string, string> = { isDemo: 'true' }, name = '成交.csv') {
    const boundary = 'xxBOUNDARYxx';
    const parts = Object.entries(fields).map(
      ([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
    );
    const payload = Buffer.concat([
      Buffer.from(`${parts.join('')}--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n` +
        'Content-Type: text/csv\r\n\r\n'),
      Buffer.from(csv),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return post('/imports', payload, { 'content-type': `multipart/form-data; boundary=${boundary}` });
  }

  const count = async (table: string): Promise<number> =>
    Number((await db.pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

  const line = (id: string, rest: string) => `2026-12-20,1000,demo_market,${id},https://example.com/${id},${rest}`;

  // ---------- sign-in ----------

  it('signs the owner in without keeping or logging secrets', async () => {
    logs = '';
    const { response, location, state, cookie } = await startLogin();
    assert.equal(response.statusCode, 302);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(location.origin + location.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(location.searchParams.get('scope'), null);
    assert.equal(location.searchParams.get('redirect_uri'), `${ORIGIN}${BASE}/auth/callback`);
    assert.ok(cookie.httpOnly && cookie.secure && cookie.sameSite === 'Lax');

    requests.length = 0;
    const done = await callback(state, cookie.value);
    assert.equal(done.headers.location, '/admin');
    const set = done.cookies.find((c) => c.name === 'tcg_admin_session')!;
    assert.ok(set.httpOnly && set.secure && set.sameSite === 'Lax' && set.maxAge === 604800);
    assert.equal((requests[1]!.init!.headers as Record<string, string>).authorization, 'Bearer gho_secret_token');

    const stored = JSON.stringify((await db.pool.query('SELECT * FROM admin_sessions')).rows);
    assert.ok(!stored.includes(set.value) && !stored.includes('gho_'));
    for (const secret of ['gho_secret_token', 'client-secret', 'the-code', state, set.value]) {
      assert.ok(!logs.includes(secret), `logged ${secret}`);
    }
    const me = await app.inject({ url: `${BASE}/me`, cookies: { tcg_admin_session: set.value } });
    assert.deepEqual([me.json().data.githubId, me.json().data.login], [ADMIN, 'owner']);
    assert.equal(me.json().meta.isDemo, true);
  });

  it('refuses another account', async () => {
    githubUser = { id: 1, login: 'owner' };
    const before = await count('admin_sessions');
    const { state, cookie } = await startLogin();
    const response = await callback(state, cookie.value);
    assert.equal(response.headers.location, '/admin/login?error=forbidden');
    assert.equal(await count('admin_sessions'), before);
  });

  it('refuses a wrong, reused, missing or old state', async () => {
    const first = await startLogin();
    requests.length = 0;
    const expired = '/admin/login?error=expired';
    assert.equal((await callback('other', first.cookie.value)).headers.location, expired);
    assert.equal((await app.inject({ url: `${BASE}/auth/callback?code=x&state=${first.state}` })).headers.location, expired);
    assert.equal(requests.length, 0);
    assert.equal((await callback(first.state, first.cookie.value)).headers.location, '/admin');
    assert.equal((await callback(first.state, first.cookie.value)).headers.location, expired);
    const second = await startLogin();
    clock = new Date(clock.getTime() + 11 * 60_000);
    assert.equal((await callback(second.state, second.cookie.value)).headers.location, expired);
  });

  it('refuses everyone when OAuth is not configured', async () => {
    const closed = await build({ adminAuth: null });
    for (const url of ['/auth/login', '/auth/callback', '/me', '/platforms', '/nothing']) {
      const response = await closed.inject({ url: BASE + url, cookies: { tcg_admin_session: session.cookie } });
      assert.equal(response.statusCode, 403, url);
    }
    await closed.close();
  });

  it('denies by default, unknown paths included', async () => {
    for (const [method, url] of [
      ['GET', '/me'], ['GET', '/platforms'], ['GET', '/imports'], ['GET', '/imports/1'], ['GET', '/reviews'],
      ['POST', '/sales'], ['POST', '/imports'], ['POST', '/reviews/1/approve'], ['POST', '/reviews/1/dismiss'],
      ['POST', '/auth/logout'], ['GET', '/nothing'], ['DELETE', '/sales/1'], ['GET', ''], ['GET', '/'],
    ] as const) {
      const response = await app.inject({ method, url: BASE + url });
      assert.equal(response.statusCode, 401, `${method} ${url}`);
      assert.equal(response.headers['cache-control'], 'no-store');
    }
    assert.equal((await get('/nothing')).statusCode, 404);
  });

  it('requires the CSRF token and the right origin for writes', async () => {
    const before = await count('sales');
    for (const headers of [
      { 'x-csrf-token': '' }, { 'x-csrf-token': 'wrong' }, { origin: 'https://evil.example' }, { origin: '' },
    ]) {
      const response = await post('/sales', sale(), headers);
      assert.equal(response.statusCode, 403, JSON.stringify(headers));
    }
    assert.equal(await count('sales'), before);
  });

  it('revokes on logout, expires after 7 days and follows ADMIN_GITHUB_ID', async () => {
    assert.equal((await post('/auth/logout')).statusCode, 204);
    assert.equal((await get('/me')).statusCode, 401);

    session = await signIn();
    clock = new Date(clock.getTime() + 7 * 86_400_000 + 1000);
    assert.equal((await get('/me')).statusCode, 401);
    await signIn();
    const expired = await db.pool.query('SELECT 1 FROM admin_sessions WHERE expires_at <= $1', [clock]);
    assert.equal(expired.rowCount, 0);

    session = await signIn();
    const changed = await build({ adminAuth: { clientId: 'c', clientSecret: 's', allowedGithubId: '7' } });
    const response = await changed.inject({ url: `${BASE}/me`, cookies: { tcg_admin_session: session.cookie } });
    assert.equal(response.statusCode, 403);
    assert.equal((await get('/me')).statusCode, 401);
    await changed.close();
  });

  // One request to /auth/login from a socket address, optionally with a forwarded chain.
  const attempt = (remoteAddress: string, forwarded?: string) =>
    app.inject({
      url: `${BASE}/auth/login`,
      remoteAddress,
      headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
    });
  const passed = (r: { headers: Record<string, unknown> }) => String(r.headers.location).startsWith('https://github.com/');
  const BUSY = '/admin/login?error=busy';

  it('ignores X-Forwarded-For from untrusted addresses', async () => {
    for (let i = 0; i < 10; i++) assert.ok(passed(await attempt('198.51.100.1', `10.0.0.${i}`)), `attempt ${i}`);
    const last = await attempt('198.51.100.1', '10.0.0.99');
    assert.equal(last.statusCode, 302);
    assert.equal(last.headers.location, BUSY);
    assert.equal(last.headers['cache-control'], 'no-store');
    // Forging an address neither escapes the limit nor spends that address's quota.
    for (let i = 0; i < 11; i++) await attempt('198.51.100.2', '203.0.113.9');
    assert.ok(passed(await attempt('203.0.113.9')));
  });

  it('limits by the address a trusted proxy appended, not by what the client claimed', async () => {
    // What the backend receives: "<sent by the client>, <appended by the proxy>".
    for (let i = 0; i < 10; i++) {
      assert.ok(passed(await attempt('127.0.0.1', `9.9.9.${i}, 203.0.113.5`)), `attempt ${i}`);
    }
    assert.equal((await attempt('127.0.0.1', '9.9.9.99, 203.0.113.5')).headers.location, BUSY);
    for (let i = 0; i < 11; i++) await attempt('127.0.0.1', '203.0.113.6, 203.0.113.7');
    assert.ok(passed(await attempt('127.0.0.1', '203.0.113.6')), 'a named address is not locked out');
    assert.ok(passed(await attempt('::1', '203.0.113.8')));
  });

  it('follows TRUST_PROXY', async () => {
    await app.close();
    app = await build({ trustProxy: ['10.0.0.0/8'] });
    for (let i = 0; i < 10; i++) await attempt('10.1.2.3', '203.0.113.5');
    assert.equal((await attempt('10.1.2.3', '203.0.113.5')).headers.location, BUSY);
    assert.ok(passed(await attempt('10.1.2.3', '203.0.113.6')));
  });

  it('redirects a limited callback too', async () => {
    let last = '';
    for (let i = 0; i < 11; i++) last = (await callback('x', 'y')).headers.location as string;
    assert.equal(last, BUSY);
  });

  it('keeps query strings of admin paths out of the log', async () => {
    logs = '';
    const query = '?code=oauth-code-secret&state=oauth-state-secret';
    const paths = [
      `${BASE}/auth/callback`, `${BASE}/auth/callback/`, `${BASE}/AUTH/Callback`, '/API/V1/ADMIN/AUTH/CALLBACK',
      '/api/v1/%61dmin/auth/callback', '/api/v1//admin/auth/callback', '/Admin/login', `${BASE}/auth/login`,
    ];
    for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS'] as const) {
      for (const path of paths) await app.inject({ method, url: path + query });
    }
    await app.inject({ url: `${BASE}/auth/callback%3Fcode=oauth-code-secret` });
    assert.equal(logs.split('"incoming request"').length - 1 > 8, true);
    assert.ok(!logs.includes('secret'), logs.split('\n').find((l) => l.includes('secret')));
    await app.inject({ url: '/api/v1/cards?q=visible-keyword' });
    assert.ok(logs.includes('visible-keyword'), 'public queries are still logged');
  });

  it('answers an admin URL that cannot be decoded without repeating or logging it', async () => {
    logs = '';
    const query = '?code=oauth-code-secret&state=oauth-state-secret';
    for (const path of [`${BASE}/%ZZ`, `${BASE}/reviews/%ZZ/approve`, `${BASE}/auth/callback%ZZ`, '/api/v1/%61dmin/%ZZ']) {
      for (const method of ['GET', 'POST'] as const) {
        const res = await app.inject({ method, url: path + query });
        assert.deepEqual([res.statusCode, res.json()], [400, {
          error: { code: 'INVALID_PARAMETER', message: 'Malformed request', details: [] },
        }], path);
        assert.equal(res.headers['set-cookie'], undefined);
      }
    }
    assert.ok(!logs.includes('secret'), logs.split('\n').find((l) => l.includes('secret')));
  });

  // ---------- writes ----------

  it('lists platforms', async () => {
    assert.deepEqual((await get('/platforms')).json().data.items, [
      { id: 'demo_market', name: 'Demo', isActive: true }, { id: 'mercari', name: 'メルカリ', isActive: true },
      { id: 'old_market', name: 'Old', isActive: false }, { id: 'snkrdunk', name: 'SNKRDUNK', isActive: true },
      { id: 'yahoo_auction', name: 'Yahoo!オークション', isActive: true },
      { id: 'yahoo_fleamarket', name: 'Yahoo!フリマ', isActive: true },
    ]);
  });

  it('carries an approximate date from a manual sale or a review to the sale', async () => {
    const added = (await post('/sales', sale({ soldOnApprox: true }))).json().data;
    assert.equal(added.soldOnApprox, true);
    assert.equal((await post('/sales', sale({ soldOnApprox: 'yes' }))).statusCode, 422);

    const csv = (await upload(`${HEAD}\n${line('approx1', 'PSA10 TDGS-JP040,,,,')}`)).json().data;
    const [item] = (await get(`/reviews?importId=${csv.id}`)).json().data.items;
    assert.equal(item.soldOnApprox, false);
    await db.pool.query('UPDATE review_queue SET sold_on_approx = true WHERE id = $1', [item.id]);
    const approved = await post(`/reviews/${item.id}/approve`, { cardId, grade: 'PSA-10' });
    assert.equal(approved.json().data.soldOnApprox, true);
  });

  it('queues a CSV title that names another card than its number', async () => {
    const { data } = (await upload(`${HEAD}\n${line('name1', 'PSA10 SM-51 星塵龍,,,,')}\n${line('name2', 'PSA10 SM-51,,,,')}`)).json();
    assert.deepEqual([data.acceptedRows, data.reviewRows, data.errorRows], [1, 1, 0]);
    const [item] = (await get(`/reviews?importId=${data.id}`)).json().data.items;
    assert.deepEqual(item.reasons, ['CARD_NAME_MISMATCH']);
  });

  it('adds a sale once, with an audit entry', async () => {
    const audits = await count('admin_audit_log');
    const calls = invalidated;
    const input = sale({ grade: 'ARS-10plus', title: 'デモ' });
    const response = await post('/sales', input);
    assert.equal(response.statusCode, 201);
    const data = response.json().data;
    assert.deepEqual(
      { ...data, id: '' },
      { id: '', cardId, grade: 'ARS-10plus', priceJpy: 198000, soldOn: '2026-12-23', soldOnApprox: false,
        platform: { id: 'demo_market', name: 'Demo' }, url: 'https://example.com/1', linkStatus: 'unknown', isDemo: true },
    );
    assert.equal(invalidated, calls + 1);
    assert.equal(await count('admin_audit_log'), audits + 1);

    const again = await post('/sales', { ...input, isDemo: false });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().error.details[0].saleId, data.id);
    assert.equal(await count('admin_audit_log'), audits + 1);

    const racing = sale();
    const both = await Promise.all([post('/sales', racing), post('/sales', racing)]);
    assert.deepEqual(both.map((r) => r.statusCode).sort(), [201, 409]);
  });

  it('answers bad input with 4xx, never 500', async () => {
    const all = await post('/sales', {});
    assert.equal(all.statusCode, 422);
    assert.equal(all.json().error.details.length, 8);
    for (const bad of [
      { cardId: '999999' }, { cardId: '99999999999999999999' }, { cardId: 12 }, { grade: 'PSA-9.5' },
      { soldOn: '2026-12-26' }, { soldOn: '2026-02-30' }, { priceJpy: 1.5 }, { priceJpy: 1e12 }, { priceJpy: '1' },
      { platformId: 'old_market' }, { platformId: 'a\0' }, { listingId: 'a\0b' }, { listingId: 'x'.repeat(5000) },
      { listingId: 'a\u0085b' }, { listingId: {} }, { url: 'javascript:alert(1)' }, { url: 'http:///example.com' },
      { url: 'https://example.com/\u0085' }, { title: 'a\0' }, { title: '\ud800' }, { title: 5 }, { isDemo: 'true' },
    ]) {
      const response = await post('/sales', sale(bad));
      assert.equal(response.statusCode, 422, JSON.stringify(bad));
    }
    const json = { 'content-type': 'application/json' };
    for (const payload of ['{', 'null', '[]', '"x"', '{"__proto__":{"a":1}}']) {
      assert.equal((await post('/sales', payload, json)).statusCode, 400, payload);
    }
    for (const path of ['/imports/99999999999999999999', '/imports/abc', '/imports/%00']) {
      assert.equal((await get(path)).statusCode, 404, path);
    }
    for (const path of ['/reviews?importId=1e3', '/reviews?status=x', '/reviews?limit=0', '/imports?cursor=%00',
      '/imports?isDemo=true&isDemo=false']) {
      assert.equal((await get(path)).statusCode, 400, path);
    }
    assert.equal((await post('/reviews/99999999999999999999/dismiss', {})).statusCode, 404);
    assert.equal((await post('/imports', { a: 1 })).statusCode, 400);
  });

  it('checks a CSV without writing, then imports it', async () => {
    await post('/sales', sale({ listingId: 'taken' }));
    const csv = [
      HEAD,
      line('a1', ',TDGS-JP040,holographic,PSA,10'),
      line('a2', 'PSA10 SM-51,,,,'),
      line('a3', 'PSA10 TDGS-JP040,,,,'),
      line('a4', 'PSA10相当 SM-51,,,,'),
      line('a5', ',ZZZ-JP001,relief,PSA,10'),
      line('taken', 'PSA10 SM-51,,,,'),
      line('a1', 'PSA10 SM-51,,,,'),
      line('a6', 'PSA10 SM-51\0,,,,'),
      '2026-12-20,abc,demo_market,a7,https://example.com/7,x,,,,',
    ].join('\n');
    const before = [await count('sales'), await count('review_queue'), await count('import_batches'),
      await count('admin_audit_log')];

    const dry = await upload(csv, { isDemo: 'true', dryRun: 'true' });
    assert.equal(dry.statusCode, 200, dry.body);
    const expected = { totalRows: 9, acceptedRows: 2, reviewRows: 1, rejectedRows: 1, errorRows: 5 };
    const pick = (d: any) => Object.fromEntries(Object.keys(expected).map((k) => [k, d[k]]));
    assert.deepEqual(pick(dry.json().data), expected);
    assert.equal(dry.json().data.id, null);
    assert.deepEqual(
      dry.json().data.rowErrors.map((e: any) => `${e.line}:${e.code}`),
      ['6:UNKNOWN_CARD', '7:DUPLICATE_LISTING', '8:DUPLICATE_LISTING', '9:INVALID_ENCODING', '10:INVALID_PRICE'],
    );
    assert.deepEqual([await count('sales'), await count('review_queue'), await count('import_batches'),
      await count('admin_audit_log')], before);

    const done = (await upload(csv)).json().data;
    assert.deepEqual(pick(done), expected);
    assert.deepEqual([done.fileName, done.status, done.createdAt], ['成交.csv', 'completed', '2026-12-25T03:00:00Z']);
    assert.equal(await count('sales'), before[0]! + 2);
    assert.equal(await count('review_queue'), before[1]! + 2);
    assert.equal(await count('admin_audit_log'), before[3]! + 1);

    const one = (await get(`/imports/${done.id}`)).json().data;
    assert.deepEqual(pick(one), expected);
    assert.deepEqual(one.rowErrors, done.rowErrors);

    const extra = (await upload(`${HEAD},memo\n${line('m1', 'PSA10 TDGS-JP040,,,,')},x`)).json().data;
    assert.equal(extra.ignoredColumns.length, 1);
    assert.deepEqual((await get(`/imports/${extra.id}`)).json().data.ignoredColumns, extra.ignoredColumns);

    // Listings now have a sale or wait for review.
    const second = (await upload(csv)).json().data;
    assert.deepEqual([second.acceptedRows, second.reviewRows, second.rejectedRows, second.errorRows], [0, 0, 0, 9]);
    const list = (await get('/imports?limit=1&isDemo=true')).json().data;
    assert.equal(list.items[0].id, second.id);
    assert.equal(list.items[0].rowErrors, undefined);
    const next = (await get(`/imports?limit=1&cursor=${list.nextCursor}`)).json().data;
    assert.equal(next.items[0].id, extra.id);
  });

  it('refuses unreadable files and does not turn other encodings into data', async () => {
    const before = await count('import_batches');
    assert.equal((await upload('')).json().error.details[0].code, 'EMPTY_FILE');
    assert.equal((await upload('a,b\n1,2')).statusCode, 422);
    assert.equal((await upload(HEAD, {})).statusCode, 422);
    assert.equal((await upload(HEAD, { isDemo: 'true', dryRun: 'yes' })).statusCode, 422);
    const large = await upload(Buffer.alloc(MAX_CSV_BYTES + 1, 'a'));
    assert.equal(large.statusCode, 413);
    assert.equal(large.json().error.code, 'FILE_TOO_LARGE');
    assert.equal(await count('import_batches'), before);

    // Shift_JIS bytes in the title.
    const sjis = Buffer.concat([
      Buffer.from(`${HEAD}\n2026-12-20,1000,demo_market,s1,https://example.com/s1,`),
      Buffer.from([0x90, 0xaf]),
      Buffer.from(',,,,'),
    ]);
    const response = await upload(sjis, { isDemo: 'true', dryRun: 'true' });
    assert.equal(response.json().data.rowErrors[0].code, 'INVALID_ENCODING');
  });

  it('imports concurrently without counting a listing twice', async () => {
    const rows = Array.from({ length: 50 }, (_, i) => line(`c${i}`, 'PSA10 SM-51,,,,'));
    const results = await Promise.all([upload([HEAD, ...rows].join('\n')), upload([HEAD, ...rows.reverse()].join('\n'))]);
    assert.deepEqual(results.map((r) => r.json().data.acceptedRows).sort((a, b) => a - b), [0, 50]);
  });

  it('returns only the first row errors, with the real count', async () => {
    // Parser errors and catalogue errors alternate, so the cap has to apply after merging them by line.
    const rows = Array.from({ length: 1200 }, (_, i) =>
      i % 2 === 0 ? line(`cap${i}`, ',ZZZ-JP001,relief,PSA,10') : 'x');
    const done = (await upload([HEAD, ...rows].join('\n'))).json().data;
    assert.deepEqual([done.totalRows, done.errorRows, done.rowErrors.length], [1200, 1200, 1000]);
    assert.deepEqual(done.rowErrors.map((e: any) => e.line), Array.from({ length: 1000 }, (_, i) => i + 2));
    const stored = (await get(`/imports/${done.id}`)).json().data;
    assert.deepEqual([stored.errorRows, stored.rowErrors.length], [1200, 1000]);
  });

  it('refuses unknown, repeated or truncated multipart fields instead of importing', async () => {
    const field = (name: string, value: string, extra = '') =>
      `Content-Disposition: form-data; name="${name}"\r\n${extra}\r\n${value}`;
    const file = (name: string) =>
      `Content-Disposition: form-data; name="${name}"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n` +
      `${HEAD}\n${line('mp1', 'PSA10 SM-51,,,,')}`;
    const send = (...parts: string[]) =>
      post('/imports', `${parts.map((p) => `--B\r\n${p}\r\n`).join('')}--B--\r\n`,
        { 'content-type': 'multipart/form-data; boundary=B' });
    const isDemo = field('isDemo', 'true');
    const before = [await count('sales'), await count('import_batches')];
    const cases: [string, string, string[]][] = [
      ['dryrun', 'UNKNOWN_FIELD', [isDemo, field('dryrun', 'true'), file('file')]],
      ['csv', 'UNKNOWN_FIELD', [isDemo, file('file'), file('csv')]],
      ['dryRun', 'UNKNOWN_FIELD', [isDemo, file('file'), file('dryRun')]],
      ['file', 'UNKNOWN_FIELD', [isDemo, file('file'), field('file', 'x')]],
      ['dryRun', 'DUPLICATE_FIELD', [isDemo, field('dryRun', 'true'), field('dryRun', 'false'), file('file')]],
      ['isDemo', 'DUPLICATE_FIELD', [isDemo, isDemo, file('file')]],
      ['file', 'DUPLICATE_FIELD', [isDemo, file('file'), file('file')]],
      ['dryRun', 'TRUNCATED_VALUE', [isDemo, field('dryRun', `true${' '.repeat(200)}`), file('file')]],
      ['dryRun', 'INVALID_VALUE', [isDemo, field('dryRun', 'true', 'Content-Type: application/json\r\n'), file('file')]],
    ];
    for (const [name, code, parts] of cases) {
      const response = await send(...parts);
      assert.equal(response.statusCode, 422, `${name} ${code}: ${response.body}`);
      assert.ok(response.json().error.details.some((d: any) => d.field === name && d.code === code), response.body);
    }
    assert.deepEqual([await count('sales'), await count('import_batches')], before);
    assert.equal((await send(isDemo, field('dryRun', 'true'), file('file'))).statusCode, 200);
  });

  // ---------- reviews ----------

  async function pending(id: string): Promise<string> {
    await upload([HEAD, line(id, 'PSA10 TDGS-JP040,,,,')].join('\n'));
    return (await db.pool.query('SELECT id FROM review_queue WHERE listing_id = $1', [id])).rows[0].id;
  }

  it('does not add a sale by hand for a listing that waits for review', async () => {
    const id = await pending('w1');
    const before = [await count('sales'), await count('admin_audit_log')];
    const response = await post('/sales', sale({ listingId: 'w1' }));
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(response.json().error.code, 'DUPLICATE_LISTING');
    assert.deepEqual(response.json().error.details, [{ reviewId: id }]);
    assert.deepEqual([await count('sales'), await count('admin_audit_log')], before);
    // Once dismissed it no longer blocks; once a sale exists the answer names the sale.
    await post(`/reviews/${id}/dismiss`, {});
    const added = await post('/sales', sale({ listingId: 'w1' }));
    assert.equal(added.statusCode, 201);
    await db.pool.query(`UPDATE review_queue SET status = 'pending', resolved_at = NULL, note = NULL WHERE id = $1`, [id]);
    const again = (await post('/sales', sale({ listingId: 'w1' }))).json().error.details;
    assert.equal(again[0].saleId, added.json().data.id);
    assert.equal(again[0].reviewId, undefined);
  });

  it('never ends up with both a sale and a pending review when they arrive together', async () => {
    for (let i = 0; i < 10; i++) {
      const listingId = `race${i}`;
      await Promise.all([
        upload([HEAD, line(listingId, 'PSA10 TDGS-JP040,,,,')].join('\n')),
        post('/sales', sale({ listingId })),
      ]);
      const { rows } = await db.pool.query(
        `SELECT (SELECT count(*) FROM sales WHERE listing_id = $1)::int AS sales,
                (SELECT count(*) FROM review_queue WHERE listing_id = $1 AND status = 'pending')::int AS reviews`,
        [listingId],
      );
      assert.equal(rows[0].sales + rows[0].reviews, 1, listingId);
    }
  });

  it('lists reviews with candidates', async () => {
    const id = await pending('r1');
    const response = await get('/reviews?limit=50');
    const item = response.json().data.items.find((i: any) => i.id === id);
    assert.deepEqual(item.reasons, ['RARITY_NOT_STATED']);
    assert.equal(item.parsed.cardNumber, 'TDGS-JP040');
    assert.deepEqual(item.candidates, [{
      id: cardId, cardNumber: 'TDGS-JP040', series: 6, rarity: 'holographic',
      names: { 'zh-TW': '星塵龍', ja: null, en: null }, plateGlyph: '星', image: null,
    }]);
    assert.ok(response.json().data.total >= 1);
  });

  it('approves once, even when asked twice at the same time', async () => {
    const id = await pending('r2');
    const audits = await count('admin_audit_log');
    const body = { cardId: secondCardId, grade: 'PSA-9', note: null };
    const both = await Promise.all([post(`/reviews/${id}/approve`, body), post(`/reviews/${id}/approve`, body)]);
    assert.deepEqual(both.map((r) => r.statusCode).sort(), [201, 409]);
    assert.equal(both.find((r) => r.statusCode === 409)!.json().error.code, 'ALREADY_RESOLVED');
    const created = both.find((r) => r.statusCode === 201)!.json().data;
    assert.deepEqual([created.cardId, created.grade, created.isDemo], [secondCardId, 'PSA-9', true]);
    assert.equal(await count('admin_audit_log'), audits + 1);
    assert.equal((await post(`/reviews/${id}/dismiss`, {})).statusCode, 409);
  });

  it('keeps the item pending when approval fails', async () => {
    const id = await pending('r3');
    assert.equal((await post(`/reviews/${id}/approve`, { cardId: '999999', grade: 'PSA-10' })).statusCode, 422);
    assert.equal((await post(`/reviews/${id}/approve`, {})).statusCode, 422);
    // POST /sales refuses a pending listing, so the sale has to come from elsewhere.
    await db.pool.query(
      `INSERT INTO sales (card_print_id, grading_company, grade, platform_id, listing_id, url, price_jpy, sold_on, is_demo)
       VALUES ($1, 'PSA', '10', 'demo_market', 'r3', 'https://example.com/r3', 1000, '2026-12-20', true)`,
      [cardId],
    );
    const response = await post(`/reviews/${id}/approve`, { cardId, grade: 'PSA-10' });
    assert.equal(response.json().error.code, 'DUPLICATE_LISTING');
    const row = await db.pool.query('SELECT status FROM review_queue WHERE id = $1', [id]);
    assert.equal(row.rows[0].status, 'pending');
  });

  it('dismisses and keeps the record', async () => {
    const id = await pending('r4');
    assert.equal((await post(`/reviews/${id}/dismiss`, { note: 'a\0' })).statusCode, 422);
    const response = await post(`/reviews/${id}/dismiss`, { note: '重複' });
    assert.equal(response.statusCode, 200);
    assert.deepEqual([response.json().data.status, response.json().data.note], ['dismissed', '重複']);
    const log = await db.pool.query('SELECT github_id, action, target FROM admin_audit_log ORDER BY id DESC LIMIT 1');
    assert.deepEqual(log.rows[0], { github_id: ADMIN, action: 'review.dismiss', target: `review:${id}` });
    assert.equal((await post(`/reviews/${await pending('r5')}/dismiss`)).statusCode, 200);
  });
});
