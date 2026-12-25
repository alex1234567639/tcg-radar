import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { lookupPrints, parseCardNumber, type CardCatalogue } from '../core/card-number.ts';
import { envelope, type AppContext } from '../http/context.ts';
import { ApiError } from '../http/errors.ts';
import { requireSession } from './auth.ts';
import {
  audit, cardSummaries, insertSales, loadCatalogue, lockSaleWrites, readSale, transaction, type CardSummary,
} from './db.ts';
import {
  choice, encodeCursor, fieldError, gradeFromToken, idParameter, invalid, isId, objectBody, optionalNote, page,
  type FieldError, type Query,
} from './input.ts';
import { duplicateListing, findSaleId } from './sales.ts';

type Row = Record<string, any>;

function candidateIds(catalogue: CardCatalogue, cardNumber: unknown): string[] {
  const number = typeof cardNumber === 'string' ? parseCardNumber(cardNumber) : null;
  return number ? lookupPrints(catalogue, number).map((p) => p.id) : [];
}

async function toReviews(db: PoolClient | AppContext['adminPool'], rows: readonly Row[]) {
  const catalogue = await loadCatalogue(db);
  const ids = rows.map((r) => candidateIds(catalogue, r.parsed.cardNumber));
  const cards = await cardSummaries(db, [...new Set(ids.flat())]);
  return rows.map((r, i) => ({
    id: r.id as string,
    importId: r.import_batch_id as string | null,
    isDemo: r.is_demo as boolean,
    status: r.status as string,
    verdict: r.verdict as string,
    reasons: r.reasons as string[],
    title: r.title as string,
    platformId: r.platform_id as string,
    listingId: r.listing_id as string,
    url: r.url as string,
    priceJpy: r.price_jpy as number,
    soldOn: r.sold_on as string,
    soldOnApprox: r.sold_on_approx as boolean,
    parsed: r.parsed,
    candidates: ids[i]!.map((id) => cards.get(id)).filter((c): c is CardSummary => c !== undefined),
    saleId: r.sale_id as string | null,
    note: r.note as string | null,
    createdAt: (r.created_at as Date).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    resolvedAt: (r.resolved_at as Date | null)?.toISOString().replace(/\.\d{3}Z$/, 'Z') ?? null,
  }));
}

/** Locks the row, so of two concurrent decisions the second one sees the first. */
async function lockPending(db: PoolClient, id: string): Promise<Row> {
  const { rows } = isId(id)
    ? await db.query('SELECT * FROM review_queue WHERE id = $1 FOR UPDATE', [id])
    : { rows: [] };
  const row = rows[0];
  if (!row) throw new ApiError('NOT_FOUND', 'No such review item');
  if (row.status !== 'pending') throw new ApiError('ALREADY_RESOLVED', 'This item was already resolved');
  return row;
}

export function registerReviewRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/reviews', async (request) => {
    const query = request.query as Query;
    const filters = [
      choice(query, 'status', ['pending', 'approved', 'dismissed']) ?? 'pending',
      choice(query, 'verdict', ['needs_review', 'rejected']),
      idParameter(query, 'importId'),
      choice(query, 'isDemo', ['true', 'false']),
    ];
    const { limit, after } = page(query);
    const where = `status = $1 AND ($2::text IS NULL OR verdict = $2)
      AND ($3::bigint IS NULL OR import_batch_id = $3) AND ($4::boolean IS NULL OR is_demo = $4)`;
    const total = await ctx.adminPool.query<{ n: string }>(
      `SELECT count(*) AS n FROM review_queue WHERE ${where}`,
      filters,
    );
    const { rows } = await ctx.adminPool.query(
      `SELECT * FROM review_queue WHERE ${where} AND ($5::bigint IS NULL OR id > $5) ORDER BY id LIMIT $6`,
      [...filters, after, limit + 1],
    );
    const items = await toReviews(ctx.adminPool, rows.slice(0, limit));
    return envelope(ctx, {
      total: Number(total.rows[0]!.n),
      items,
      nextCursor: rows.length > limit ? encodeCursor(items.at(-1)!.id) : null,
    });
  });

  app.post('/reviews/:id/approve', async (request, reply) => {
    const session = requireSession(request);
    const { id } = request.params as { id: string };
    const body = objectBody(request.body);
    const errors: FieldError[] = [];
    const cardId = body.cardId;
    if (!isId(cardId)) errors.push(fieldError('cardId', cardId ? 'UNKNOWN_CARD' : 'MISSING_VALUE', cardId));
    const grade = gradeFromToken(body.grade);
    if (!grade) errors.push(fieldError('grade', body.grade ? 'INVALID_GRADE' : 'MISSING_VALUE', body.grade));
    const note = optionalNote(body.note, errors);
    if (errors.length > 0) throw invalid(errors);

    const sale = await transaction(ctx.adminPool, async (db) => {
      await lockSaleWrites(db);
      const item = await lockPending(db, id);
      if ((await db.query('SELECT 1 FROM card_prints WHERE id = $1', [cardId])).rowCount !== 1) {
        throw invalid([fieldError('cardId', 'UNKNOWN_CARD', cardId)]);
      }
      const [row] = await insertSales(db, [{
        cardPrintId: cardId as string,
        gradingCompany: grade!.company,
        grade: grade!.grade,
        platformId: item.platform_id,
        listingId: item.listing_id,
        url: item.url,
        priceJpy: item.price_jpy,
        soldOn: item.sold_on,
        soldOnApprox: item.sold_on_approx,
        title: item.title,
        isDemo: item.is_demo,
        importBatchId: item.import_batch_id,
      }]);
      if (!row) {
        throw duplicateListing(item.listing_id, await findSaleId(db, item.platform_id, item.listing_id));
      }
      const now = ctx.now();
      await db.query(
        `UPDATE review_queue SET status = 'approved', sale_id = $2, note = $3, resolved_at = $4 WHERE id = $1`,
        [id, row.id, note, now],
      );
      await audit(db, session.githubId, 'review.approve', `review:${id} sale:${row.id}`, now);
      return readSale(db, row.id);
    });
    ctx.invalidateCatalogue();
    return reply.code(201).send(envelope(ctx, sale));
  });

  app.post('/reviews/:id/dismiss', async (request) => {
    const session = requireSession(request);
    const { id } = request.params as { id: string };
    const errors: FieldError[] = [];
    const note = optionalNote(request.body === undefined ? null : objectBody(request.body).note, errors);
    if (errors.length > 0) throw invalid(errors);
    const item = await transaction(ctx.adminPool, async (db) => {
      await lockPending(db, id);
      const now = ctx.now();
      const { rows } = await db.query(
        `UPDATE review_queue SET status = 'dismissed', note = $2, resolved_at = $3 WHERE id = $1 RETURNING *`,
        [id, note, now],
      );
      await audit(db, session.githubId, 'review.dismiss', `review:${id}`, now);
      return (await toReviews(db, rows))[0]!;
    });
    return envelope(ctx, item);
  });
}
