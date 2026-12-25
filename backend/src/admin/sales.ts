import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { toTokyoDate } from '../core/dates.ts';
import { parseImportDate } from '../core/import-csv.ts';
import { formatGradeToken } from '../core/list-query.ts';
import { normalizeText } from '../core/normalize.ts';
import { envelope, type AppContext } from '../http/context.ts';
import { ApiError } from '../http/errors.ts';
import { requireSession } from './auth.ts';
import {
  audit, cardSummaries, insertSales, lockSaleWrites, readSale, toSale, transaction, type NewSale,
} from './db.ts';
import {
  choice, fieldError, gradeFromToken, idParameter, invalid, isId, isListingId, isStorable, isStorableUrl,
  MAX_TEXT_LENGTH, objectBody, type FieldError, type Query,
} from './input.ts';

export const MAX_PRICE = 2_147_483_647;
export const EARLIEST = '1999-01-01';
const DELETED_BY_OWNER = 'DELETED_BY_OWNER';

export const duplicateListing = (listingId: string, saleId: string | null) =>
  new ApiError('DUPLICATE_LISTING', 'This listing already has a sale', [
    { ...fieldError('listingId', 'DUPLICATE_LISTING', listingId), saleId },
  ]);

export async function findSaleId(
  db: { query: AppContext['adminPool']['query'] },
  platformId: string,
  listingId: string,
): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM sales WHERE platform_id = $1 AND listing_id = $2',
    [platformId, listingId],
  );
  return rows[0]?.id ?? null;
}

async function checkNotPending(db: PoolClient, platformId: string, listingId: string): Promise<void> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM review_queue WHERE platform_id = $1 AND listing_id = $2 AND status = 'pending'`,
    [platformId, listingId],
  );
  if (rows[0]) throw new ApiError('DUPLICATE_LISTING', 'This listing is waiting for review', [{ reviewId: rows[0].id }]);
}

type SaleFields = Omit<NewSale, 'isDemo' | 'importBatchId'>;

/** The fields a new sale and an edited one share. `kept` is the platform the sale is already on. */
async function readFields(
  ctx: AppContext, body: Record<string, unknown>, errors: FieldError[], kept: string | null = null,
): Promise<SaleFields> {
  const bad = (field: string, code: string) => {
    const missing = body[field] === undefined || body[field] === null || body[field] === '';
    errors.push(fieldError(field, missing ? 'MISSING_VALUE' : code, body[field]));
  };
  const { cardId, soldOn, priceJpy, platformId, title } = body;

  if (typeof cardId !== 'string' || cardId === '') bad('cardId', 'UNKNOWN_CARD');
  else {
    const found = isId(cardId) &&
      (await ctx.adminPool.query('SELECT 1 FROM card_prints WHERE id = $1', [cardId])).rowCount === 1;
    if (!found) bad('cardId', 'UNKNOWN_CARD');
  }
  const grade = gradeFromToken(body.grade);
  if (!grade) bad('grade', 'INVALID_GRADE');

  const date = typeof soldOn === 'string' ? parseImportDate(soldOn) : null;
  // The API takes YYYY-MM-DD only, not the spellings a CSV may use.
  if (date === null || date !== soldOn || date < EARLIEST) bad('soldOn', 'INVALID_DATE');
  else if (date > toTokyoDate(ctx.now())) bad('soldOn', 'FUTURE_DATE');

  if (typeof priceJpy !== 'number' || !Number.isInteger(priceJpy) || priceJpy <= 0 || priceJpy > MAX_PRICE) {
    bad('priceJpy', 'INVALID_PRICE');
  }
  // A platform that was switched off takes no more sales but keeps the ones it has.
  const platform = typeof platformId === 'string' && isStorable(platformId)
    ? await ctx.adminPool.query('SELECT 1 FROM platforms WHERE id = $1 AND (is_active OR id = $2)', [platformId, kept])
    : null;
  if (platform?.rowCount !== 1) bad('platformId', 'UNKNOWN_PLATFORM');

  // Normalized as in CSV import, or the same listing could be entered twice.
  const listingId = typeof body.listingId === 'string' ? body.listingId.normalize('NFKC').trim() : '';
  if (!isListingId(listingId)) bad('listingId', 'INVALID_LISTING_ID');
  const url = typeof body.url === 'string' ? body.url.trim() : '';
  if (!isStorableUrl(url)) bad('url', 'INVALID_URL');

  if (title !== undefined && title !== null &&
      !(typeof title === 'string' && title.length <= MAX_TEXT_LENGTH && isStorable(title))) {
    errors.push(fieldError('title', 'INVALID_ENCODING', title));
  }
  const soldOnApprox = body.soldOnApprox ?? false;
  if (typeof soldOnApprox !== 'boolean') errors.push(fieldError('soldOnApprox', 'INVALID_VALUE', soldOnApprox));

  // Only used when `errors` is empty.
  return {
    cardPrintId: cardId as string,
    gradingCompany: grade?.company as NewSale['gradingCompany'],
    grade: grade?.grade as string,
    platformId: platformId as string,
    listingId,
    url,
    priceJpy: priceJpy as number,
    soldOn: date as string,
    soldOnApprox: soldOnApprox as boolean,
    title: (title as string | null | undefined) || null,
  };
}

async function readNewSale(ctx: AppContext, raw: unknown): Promise<NewSale> {
  const body = objectBody(raw);
  const errors: FieldError[] = [];
  const fields = await readFields(ctx, body, errors);
  if (typeof body.isDemo !== 'boolean') errors.push(fieldError('isDemo', 'MISSING_VALUE', body.isDemo));
  if (errors.length > 0) throw invalid(errors);
  return { ...fields, isDemo: body.isDemo as boolean, importBatchId: null };
}

/** The card can have been deleted since the body was read; card writes take the same lock. */
async function checkCard(db: PoolClient, cardId: string): Promise<void> {
  if ((await db.query('SELECT 1 FROM card_prints WHERE id = $1', [cardId])).rowCount !== 1) {
    throw invalid([fieldError('cardId', 'UNKNOWN_CARD', cardId)]);
  }
}

// ---------- sales on file ----------

type Db = PoolClient | AppContext['adminPool'];
const LINK_STATUSES = ['unknown', 'alive', 'dead'] as const;
const PAGE_SIZE = 50;
const MAX_QUERY_LENGTH = 200;

const isoTime = (at: Date | null): string | null => at?.toISOString().replace(/\.\d{3}Z$/, 'Z') ?? null;

async function toAdminSales(db: Db, rows: readonly Record<string, any>[]) {
  const cards = await cardSummaries(db, [...new Set(rows.map((r) => r.card_print_id as string))]);
  return rows.map((r) => {
    const sale = {
      ...toSale(r),
      card: cards.get(r.card_print_id)!,
      listingId: r.listing_id as string,
      title: r.title as string | null,
      importId: r.import_batch_id as string | null,
      linkCheckedAt: isoTime(r.link_checked_at),
      createdAt: isoTime(r.created_at)!,
    };
    // What can be edited, in a fixed order.
    const version = createHash('sha256').update(JSON.stringify([
      sale.cardId, sale.grade, sale.soldOn, sale.soldOnApprox, sale.priceJpy, sale.platform.id, sale.listingId,
      sale.url, sale.title, sale.linkStatus,
    ])).digest('hex');
    return { ...sale, version };
  });
}
type AdminSale = Awaited<ReturnType<typeof toAdminSales>>[number];

async function readAdminSale(db: Db, id: string): Promise<AdminSale> {
  const { rows } = isId(id)
    ? await db.query(
        'SELECT s.*, p.name AS platform_name FROM sales s JOIN platforms p ON p.id = s.platform_id WHERE s.id = $1', [id])
    : { rows: [] };
  if (rows.length === 0) throw new ApiError('SALE_NOT_FOUND', 'No such sale');
  return (await toAdminSales(db, rows))[0]!;
}

async function listSales(ctx: AppContext, query: Query) {
  const badParameter = (name: string) => new ApiError('INVALID_PARAMETER', `${name} is not valid`);
  const cardId = idParameter(query, 'cardId');
  const link = choice(query, 'link', LINK_STATUSES);
  const isDemo = choice(query, 'isDemo', ['true', 'false']);
  const platform = query.platform || null;
  if (platform !== null && !(typeof platform === 'string' && isStorable(platform))) throw badParameter('platform');
  const raw = query.q ?? '';
  if (typeof raw !== 'string' || raw.length > MAX_QUERY_LENGTH || !isStorable(raw)) throw badParameter('q');
  const rawPage = query.page || '1';
  if (typeof rawPage !== 'string' || !/^[1-9]\d{0,6}$/.test(rawPage)) throw badParameter('page');
  const page = Number(rawPage);

  const q = raw.normalize('NFKC').trim();
  const number = /^#(\d+)$/.exec(q)?.[1] ?? null;
  const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  const nickname = normalizeText(q);
  const params = [
    cardId, link, isDemo, platform,
    q === '' ? null : like(q), number, nickname === '' ? null : like(nickname), raw.trim(),
  ];
  // The numbers of the parameters are the same in both statements.
  const from = `FROM sales s JOIN platforms p ON p.id = s.platform_id JOIN card_prints c ON c.id = s.card_print_id
    WHERE ($1::bigint IS NULL OR s.card_print_id = $1) AND ($2::text IS NULL OR s.link_status = $2)
      AND ($3::boolean IS NULL OR s.is_demo = $3) AND ($4::text IS NULL OR s.platform_id = $4)
      AND CASE
        WHEN $5::text IS NULL THEN true
        WHEN $6::text IS NOT NULL THEN s.id::text = $6
        ELSE s.listing_id ILIKE $5 OR s.title ILIKE $5 OR s.url = $8 OR c.card_number ILIKE $5
          OR EXISTS (SELECT 1 FROM card_names n WHERE n.card_print_id = c.id AND n.name ILIKE $5)
          OR EXISTS (SELECT 1 FROM card_aliases a WHERE a.card_print_id = c.id AND a.alias_normalized LIKE $7)
      END`;
  const { rows: [count] } = await ctx.adminPool.query<{ n: number }>(`SELECT count(*)::int AS n ${from}`, params);
  const { rows } = await ctx.adminPool.query(
    `SELECT s.*, p.name AS platform_name ${from} ORDER BY s.sold_on DESC, s.id DESC LIMIT ${PAGE_SIZE} OFFSET $9`,
    [...params, (page - 1) * PAGE_SIZE],
  );
  const total = count!.n;
  return {
    total, page, pageSize: PAGE_SIZE, pageCount: Math.ceil(total / PAGE_SIZE),
    items: await toAdminSales(ctx.adminPool, rows),
  };
}

const changedElsewhere = (sale: AdminSale) =>
  new ApiError('SALE_CHANGED', 'The sale was changed after it was loaded', [{ sale }]);

/** Demo or real cannot be changed: it belongs to the import the sale came with. */
async function editSale(ctx: AppContext, id: string, raw: unknown, githubId: string): Promise<AdminSale> {
  const body = objectBody(raw);
  const errors: FieldError[] = [];
  const before = await readAdminSale(ctx.adminPool, id);
  const next = await readFields(ctx, body, errors, before.platform.id);
  // Everything is replaced, so what a new sale may leave out would be lost here without a word.
  for (const field of ['soldOnApprox', 'title']) {
    if (body[field] === undefined) errors.push(fieldError(field, 'MISSING_VALUE', null));
  }
  const link = LINK_STATUSES.find((s) => s === body.linkStatus);
  if (!link) errors.push(fieldError('linkStatus', body.linkStatus ? 'INVALID_VALUE' : 'MISSING_VALUE', body.linkStatus));
  if (typeof body.version !== 'string' || body.version === '') {
    errors.push(fieldError('version', body.version ? 'INVALID_VALUE' : 'MISSING_VALUE', body.version));
  }
  if (errors.length > 0) throw invalid(errors);

  return transaction(ctx.adminPool, async (db) => {
    await lockSaleWrites(db);
    const current = await readAdminSale(db, id);
    if (current.version !== body.version) throw changedElsewhere(current);
    await checkCard(db, next.cardPrintId);
    if (next.platformId !== current.platform.id || next.listingId !== current.listingId) {
      const other = await findSaleId(db, next.platformId, next.listingId);
      if (other !== null) throw duplicateListing(next.listingId, other);
      await checkNotPending(db, next.platformId, next.listingId);
    }
    const grade = formatGradeToken({ company: next.gradingCompany, grade: next.grade });
    const now = ctx.now();
    const changes = ([
      ['card', current.cardId, next.cardPrintId], ['grade', current.grade, grade],
      ['soldOn', current.soldOn, next.soldOn], ['soldOnApprox', current.soldOnApprox, next.soldOnApprox],
      ['priceJpy', current.priceJpy, next.priceJpy], ['platform', current.platform.id, next.platformId],
      ['listingId', current.listingId, next.listingId], ['url', current.url, next.url],
      ['title', current.title, next.title], ['link', current.linkStatus, link],
    ] as const).filter(([, from, to]) => from !== to);
    if (changes.length === 0) return current;
    await db.query(
      `UPDATE sales SET card_print_id = $2, grading_company = $3, grade = $4, sold_on = $5, sold_on_approx = $6,
              price_jpy = $7, platform_id = $8, listing_id = $9, url = $10, title = $11,
              link_checked_at = CASE WHEN $12 = 'unknown' THEN NULL WHEN $12 = link_status THEN link_checked_at ELSE $13 END,
              link_status = $12, updated_at = $13
        WHERE id = $1`,
      [id, next.cardPrintId, next.gradingCompany, next.grade, next.soldOn, next.soldOnApprox, next.priceJpy,
        next.platformId, next.listingId, next.url, next.title, link, now],
    );
    await audit(db, githubId, 'sale.update',
      `sale:${id} ${changes.map(([name, from, to]) => `${name} ${from ?? '-'} -> ${to ?? '-'}`).join(', ')}`, now);
    return readAdminSale(db, id);
  });
}

/**
 * Deletes a sale and leaves its listing among the dismissed ones, so that pasting the same page again
 * does not bring it back.
 */
async function deleteSale(ctx: AppContext, id: string, version: unknown, githubId: string): Promise<void> {
  if (typeof version !== 'string' || version === '') throw invalid([fieldError('version', 'MISSING_VALUE', null)]);
  await transaction(ctx.adminPool, async (db) => {
    await lockSaleWrites(db);
    const sale = await readAdminSale(db, id);
    if (sale.version !== version) throw changedElsewhere(sale);
    const now = ctx.now();
    // The listing may have been corrected since the approval.
    const { rowCount } = await db.query(
      `UPDATE review_queue r SET status = 'dismissed', sale_id = NULL, resolved_at = $2,
              reasons = array_append(r.reasons, $3), platform_id = s.platform_id, listing_id = s.listing_id, url = s.url,
              price_jpy = s.price_jpy, sold_on = s.sold_on, sold_on_approx = s.sold_on_approx, title = coalesce(s.title, r.title)
         FROM sales s WHERE s.id = $1 AND r.sale_id = s.id`,
      [id, now, DELETED_BY_OWNER],
    );
    if (rowCount === 0) {
      await db.query(
        `INSERT INTO review_queue (import_batch_id, is_demo, verdict, reasons, title, platform_id, listing_id, url,
                                   price_jpy, sold_on, sold_on_approx, parsed, status, created_at, resolved_at)
         SELECT s.import_batch_id, s.is_demo, 'needs_review', ARRAY[$3], coalesce(s.title, c.card_number), s.platform_id,
                s.listing_id, s.url, s.price_jpy, s.sold_on, s.sold_on_approx,
                jsonb_build_object('gradingCompany', s.grading_company, 'grade', s.grade, 'cardNumber', c.card_number,
                                   'rarity', c.rarity, 'cardPrintId', c.id::text),
                'dismissed', $2, $2
           FROM sales s JOIN card_prints c ON c.id = s.card_print_id WHERE s.id = $1`,
        [id, now, DELETED_BY_OWNER],
      );
    }
    await db.query('DELETE FROM sales WHERE id = $1', [id]);
    await audit(db, githubId, 'sale.delete',
      `sale:${id} card:${sale.cardId} ${sale.card.cardNumber} ${sale.card.rarity} ${sale.grade} ${sale.platform.id} ` +
      `${sale.listingId} JPY ${sale.priceJpy} ${sale.soldOn}`, now);
  });
}

export function registerSaleRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/platforms', async () => {
    const { rows } = await ctx.adminPool.query(
      'SELECT id, name, is_active AS "isActive" FROM platforms ORDER BY id',
    );
    return envelope(ctx, { items: rows });
  });

  app.get('/sales', async (request) => envelope(ctx, await listSales(ctx, request.query as Query)));

  app.get('/sales/:id', async (request) =>
    envelope(ctx, await readAdminSale(ctx.adminPool, (request.params as { id: string }).id)));

  app.put('/sales/:id', async (request) => {
    const session = requireSession(request);
    const sale = await editSale(ctx, (request.params as { id: string }).id, request.body, session.githubId);
    ctx.invalidateCatalogue();
    return envelope(ctx, sale);
  });

  app.delete('/sales/:id', async (request, reply) => {
    const session = requireSession(request);
    await deleteSale(ctx, (request.params as { id: string }).id, (request.query as Query).version, session.githubId);
    ctx.invalidateCatalogue();
    return reply.code(204).send();
  });

  app.post('/sales', async (request, reply) => {
    const session = requireSession(request);
    const sale = await readNewSale(ctx, request.body);
    const created = await transaction(ctx.adminPool, async (db) => {
      await lockSaleWrites(db);
      await checkCard(db, sale.cardPrintId);
      const [row] = await insertSales(db, [sale]);
      if (!row) throw duplicateListing(sale.listingId, await findSaleId(db, sale.platformId, sale.listingId));
      // Checked under the lock that imports also take; throwing rolls the insert back.
      await checkNotPending(db, sale.platformId, sale.listingId);
      await audit(db, session.githubId, 'sale.create', `sale:${row.id}`, ctx.now());
      return readSale(db, row.id);
    });
    ctx.invalidateCatalogue();
    return reply.code(201).send(envelope(ctx, created));
  });
}
