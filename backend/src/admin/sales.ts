import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { toTokyoDate } from '../core/dates.ts';
import { parseImportDate } from '../core/import-csv.ts';
import { envelope, type AppContext } from '../http/context.ts';
import { ApiError } from '../http/errors.ts';
import { requireSession } from './auth.ts';
import { audit, insertSales, lockSaleWrites, readSale, transaction, type NewSale } from './db.ts';
import {
  fieldError, gradeFromToken, invalid, isId, isListingId, isStorable, isStorableUrl, MAX_TEXT_LENGTH, objectBody,
  type FieldError,
} from './input.ts';

export const MAX_PRICE = 2_147_483_647;
export const EARLIEST = '1999-01-01';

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

async function findPendingReviewId(db: PoolClient, platformId: string, listingId: string): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM review_queue WHERE platform_id = $1 AND listing_id = $2 AND status = 'pending'`,
    [platformId, listingId],
  );
  return rows[0]?.id ?? null;
}

async function readNewSale(ctx: AppContext, raw: unknown): Promise<NewSale> {
  const body = objectBody(raw);
  const errors: FieldError[] = [];
  const bad = (field: string, code: string) => {
    const missing = body[field] === undefined || body[field] === null || body[field] === '';
    errors.push(fieldError(field, missing ? 'MISSING_VALUE' : code, body[field]));
  };
  const { cardId, soldOn, priceJpy, platformId, title, isDemo } = body;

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
  const platform = typeof platformId === 'string' && isStorable(platformId)
    ? await ctx.adminPool.query('SELECT 1 FROM platforms WHERE id = $1 AND is_active', [platformId])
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
  if (typeof isDemo !== 'boolean') errors.push(fieldError('isDemo', 'MISSING_VALUE', isDemo));

  if (errors.length > 0) throw invalid(errors);
  return {
    cardPrintId: cardId as string,
    gradingCompany: grade!.company,
    grade: grade!.grade,
    platformId: platformId as string,
    listingId,
    url,
    priceJpy: priceJpy as number,
    soldOn: date!,
    soldOnApprox: soldOnApprox as boolean,
    title: (title as string | null | undefined) || null,
    isDemo: isDemo as boolean,
    importBatchId: null,
  };
}

export function registerSaleRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/platforms', async () => {
    const { rows } = await ctx.adminPool.query(
      'SELECT id, name, is_active AS "isActive" FROM platforms ORDER BY id',
    );
    return envelope(ctx, { items: rows });
  });

  app.post('/sales', async (request, reply) => {
    const session = requireSession(request);
    const sale = await readNewSale(ctx, request.body);
    const created = await transaction(ctx.adminPool, async (db) => {
      await lockSaleWrites(db);
      // The card can have been deleted since the body was read; card writes take the same lock.
      if ((await db.query('SELECT 1 FROM card_prints WHERE id = $1', [sale.cardPrintId])).rowCount !== 1) {
        throw invalid([fieldError('cardId', 'UNKNOWN_CARD', sale.cardPrintId)]);
      }
      const [row] = await insertSales(db, [sale]);
      if (!row) throw duplicateListing(sale.listingId, await findSaleId(db, sale.platformId, sale.listingId));
      // Checked under the lock that imports also take; throwing rolls the insert back.
      const reviewId = await findPendingReviewId(db, sale.platformId, sale.listingId);
      if (reviewId !== null) {
        throw new ApiError('DUPLICATE_LISTING', 'This listing is waiting for review', [{ reviewId }]);
      }
      await audit(db, session.githubId, 'sale.create', `sale:${row.id}`, ctx.now());
      return readSale(db, row.id);
    });
    ctx.invalidateCatalogue();
    return reply.code(201).send(envelope(ctx, created));
  });
}
