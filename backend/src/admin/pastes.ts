// Sales the owner copied from a marketplace page. The browser reads the page (core/paste-listings.ts)
// and sends only what it found; nothing here connects to a marketplace.
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import type { CardCatalogue } from '../core/card-number.ts';
import { toTokyoDate } from '../core/dates.ts';
import { parseImportDate } from '../core/import-csv.ts';
import { formatGradeToken } from '../core/list-query.ts';
import { parseTitle } from '../core/parse-title.ts';
import { isPasteListingId, listingUrl, PASTE_PLATFORMS, type PastePlatform } from '../core/paste-listings.ts';
import { buildCardNameIndex, checkCardName, suggestCards, type CardNameIndex } from '../core/suggest-cards.ts';
import type { ParseResult } from '../core/types.ts';
import { envelope, type AppContext } from '../http/context.ts';
import { ApiError } from '../http/errors.ts';
import { requireSession } from './auth.ts';
import {
  audit, cardSummaries, insertReviews, insertSales, loadCatalogue, loadNamedCards, lockSaleWrites, transaction,
  type CardSummary, type NewReview, type NewSale,
} from './db.ts';
import { fieldError, gradeFromToken, invalid, isId, isListingId, isStorable, MAX_TEXT_LENGTH, objectBody } from './input.ts';
import { isoSeconds } from './imports.ts';
import { EARLIEST, MAX_PRICE } from './sales.ts';

const MAX_ROWS = 500;
const MAX_DETAILS = 1000;
const MAX_CANDIDATES = 6;
// 500 rows of the longest titles, even with every character escaped, exceed Fastify's 1 MB.
const BODY_LIMIT = 4 * 1024 * 1024;
const LISTS = ['sales', 'reviews', 'dismissed'] as const;
type List = (typeof LISTS)[number];
type State = 'new' | 'recorded' | 'pending' | 'dismissed';

/**
 * Reason stored when the owner holds back or dismisses a title that the parser would have accepted:
 * a review item must say why it is there.
 */
const HELD_BY_OWNER = 'HELD_BY_OWNER';

interface Row {
  list: List | null;
  row: number;
  platformId: PastePlatform;
  listingId: string;
  title: string;
  priceJpy: number;
  soldOn: string | null;
  soldOnApprox: boolean;
  cardId: string | null;
  grade: ReturnType<typeof gradeFromToken>;
}

interface Detail {
  list?: List;
  row: number | null;
  field: string;
  code: string;
  value: string | null;
}

const listingKey = (platformId: string, listingId: string) => JSON.stringify([platformId, listingId]);

/** Checks everything that needs no database. Rows with an error are still returned, for later checks. */
function readRows(
  raw: readonly unknown[],
  list: List | null,
  today: string,
  seen: Set<string>,
  errors: Detail[],
): Row[] {
  return raw.map((item, row) => {
    const body = typeof item === 'object' && item !== null && !Array.isArray(item)
      ? (item as Record<string, unknown>)
      : null;
    const where = list === null ? { row } : { list, row };
    const fail = (field: string, code: string, value: unknown) => {
      if (errors.length < MAX_DETAILS) errors.push({ ...where, ...fieldError(field, code, value) });
    };
    const bad = (field: string, code: string) => {
      const value = body?.[field];
      fail(field, value === undefined || value === null || value === '' ? 'MISSING_VALUE' : code, value);
    };
    const out: Row = {
      list, row, platformId: 'mercari', listingId: '', title: '', priceJpy: 0, soldOn: null,
      soldOnApprox: false, cardId: null, grade: null,
    };
    if (!body) {
      fail('row', 'INVALID_VALUE', item);
      return out;
    }

    const { platformId, listingId, title, priceJpy, soldOn, soldOnApprox } = body;
    if (!PASTE_PLATFORMS.includes(platformId as PastePlatform)) bad('platformId', 'UNKNOWN_PLATFORM');
    else {
      out.platformId = platformId as PastePlatform;
      if (typeof listingId !== 'string' || !isListingId(listingId) || !isPasteListingId(out.platformId, listingId)) {
        bad('listingId', 'INVALID_LISTING_ID');
      } else {
        out.listingId = listingId;
        const key = listingKey(out.platformId, listingId);
        if (seen.has(key)) fail('listingId', 'DUPLICATE_LISTING', listingId);
        seen.add(key);
      }
    }

    if (typeof title !== 'string' || title.trim() === '') bad('title', 'INVALID_VALUE');
    else if (title.length > MAX_TEXT_LENGTH || !isStorable(title)) fail('title', 'INVALID_ENCODING', title);
    else out.title = title;

    // Only the check before recording may leave the price or the date unknown.
    if (priceJpy === null && list === null) {
      // Not used by the check.
    } else if (typeof priceJpy !== 'number' || !Number.isInteger(priceJpy) || priceJpy <= 0 || priceJpy > MAX_PRICE) {
      bad('priceJpy', 'INVALID_PRICE');
    } else out.priceJpy = priceJpy;

    if (!(soldOn === null && list === null)) {
      const date = typeof soldOn === 'string' ? parseImportDate(soldOn) : null;
      if (date === null || date !== soldOn || date < EARLIEST) bad('soldOn', 'INVALID_DATE');
      else if (date > today) bad('soldOn', 'FUTURE_DATE');
      else out.soldOn = date;
    }

    if (typeof soldOnApprox !== 'boolean') bad('soldOnApprox', 'INVALID_VALUE');
    else if (soldOnApprox && soldOn === null) fail('soldOnApprox', 'INVALID_VALUE', soldOnApprox);
    else out.soldOnApprox = soldOnApprox;

    if (list === 'sales') {
      if (isId(body.cardId)) out.cardId = body.cardId;
      else bad('cardId', 'UNKNOWN_CARD');
      out.grade = gradeFromToken(body.grade);
      if (!out.grade) bad('grade', 'INVALID_GRADE');
    }
    return out;
  });
}

/** A platform the owner has switched off takes no more sales, as in CSV import. */
async function checkPlatforms(db: PoolClient | Pool, rows: readonly Row[], errors: Detail[]): Promise<void> {
  const { rows: found } = await db.query<{ id: string }>('SELECT id FROM platforms WHERE is_active');
  const active = new Set(found.map((r) => r.id));
  for (const { list, row, platformId, listingId } of rows) {
    // A row without a listing id already has its error.
    if (listingId !== '' && !active.has(platformId) && errors.length < MAX_DETAILS) {
      errors.push({ ...(list === null ? {} : { list }), row, ...fieldError('platformId', 'UNKNOWN_PLATFORM', platformId) });
    }
  }
}

/** A sale counts before a pending item, and that before a dismissed one. */
async function listingStates(db: PoolClient | Pool, rows: readonly Row[]) {
  const { rows: found } = await db.query<{ sale: string | null; pending: string | null; dismissed: string | null }>(
    `SELECT s.id AS sale,
            (SELECT id FROM review_queue r WHERE r.platform_id = w.platform_id AND r.listing_id = w.listing_id
              AND r.status = 'pending') AS pending,
            (SELECT max(id) FROM review_queue r WHERE r.platform_id = w.platform_id AND r.listing_id = w.listing_id
              AND r.status = 'dismissed') AS dismissed
     FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS w(platform_id, listing_id, n)
     LEFT JOIN sales s ON s.platform_id = w.platform_id AND s.listing_id = w.listing_id
     ORDER BY w.n`,
    [rows.map((r) => r.platformId), rows.map((r) => r.listingId)],
  );
  return found.map((r): { state: State; existingId: string | null } => {
    if (r.sale !== null) return { state: 'recorded', existingId: r.sale };
    if (r.pending !== null) return { state: 'pending', existingId: r.pending };
    if (r.dismissed !== null) return { state: 'dismissed', existingId: r.dismissed };
    return { state: 'new', existingId: null };
  });
}

async function preview(ctx: AppContext, raw: unknown) {
  const { rows: input } = objectBody(raw);
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_ROWS) {
    const code = input === undefined || (Array.isArray(input) && input.length === 0) ? 'MISSING_VALUE' : 'INVALID_VALUE';
    throw invalid([{ row: null, field: 'rows', code, value: null }]);
  }
  const errors: Detail[] = [];
  const rows = readRows(input, null, toTokyoDate(ctx.now()), new Set(), errors);
  await checkPlatforms(ctx.adminPool, rows, errors);
  if (errors.length > 0) throw invalid(errors);

  const db = ctx.adminPool;
  const [states, catalogue, named] = await Promise.all([listingStates(db, rows), loadCatalogue(db), loadNamedCards(db)]);
  const names = buildCardNameIndex(named);
  const items = rows.map((row, i) => {
    const parsed = checkCardName(row.title, parseTitle(row.title, catalogue), names);
    const suggested = suggestCards(row.title, parsed, catalogue, names);
    const cardId = parsed.verdict === 'accepted' ? parsed.cardPrintId : null;
    // The certain card is always among the candidates, and first.
    const ids = cardId === null ? suggested.cardIds : [cardId, ...suggested.cardIds.filter((id) => id !== cardId)];
    const { gradingCompany: company, grade } = parsed;
    return {
      ...states[i]!,
      verdict: parsed.verdict,
      reasons: parsed.reasons,
      grade: company && grade ? formatGradeToken({ company, grade }) : null,
      cardId,
      ids: ids.slice(0, MAX_CANDIDATES),
      matchedBy: cardId === null ? suggested.matchedBy : 'number',
      doubtful: suggested.doubtful,
    };
  });
  const cards = await cardSummaries(db, [...new Set(items.flatMap((item) => item.ids))]);
  return {
    items: items.map(({ ids, matchedBy, doubtful, ...item }) => ({
      ...item,
      candidates: ids.map((id) => cards.get(id)).filter((c): c is CardSummary => c !== undefined),
      matchedBy,
      doubtful,
    })),
  };
}

/** A queued or dismissed row, with the parser's reading made here rather than taken from the browser. */
function toReview(row: Row, catalogue: CardCatalogue, names: CardNameIndex, isDemo: boolean): NewReview {
  const result: ParseResult = checkCardName(row.title, parseTitle(row.title, catalogue), names);
  const { gradingCompany, grade, cardNumber, rarity, cardPrintId } = result;
  return {
    platformId: row.platformId,
    listingId: row.listingId,
    url: listingUrl(row.platformId, row.listingId),
    priceJpy: row.priceJpy,
    soldOn: row.soldOn!,
    soldOnApprox: row.soldOnApprox,
    title: row.title,
    isDemo,
    ...(result.verdict === 'accepted'
      ? { verdict: 'needs_review', reasons: [HELD_BY_OWNER] }
      : { verdict: result.verdict, reasons: result.reasons }),
    parsed: { gradingCompany, grade, cardNumber, rarity, cardPrintId },
    status: row.list === 'dismissed' ? 'dismissed' : 'pending',
  };
}

function readRecording(ctx: AppContext, raw: unknown) {
  const body = objectBody(raw);
  const errors: Detail[] = [];
  const whole = (field: string, code: string, value: unknown) =>
    errors.push({ row: null, ...fieldError(field, code, value) });
  if (typeof body.isDemo !== 'boolean') whole('isDemo', 'MISSING_VALUE', body.isDemo);
  for (const list of LISTS) {
    if (!Array.isArray(body[list])) whole(list, body[list] === undefined ? 'MISSING_VALUE' : 'INVALID_VALUE', null);
  }
  const lists = LISTS.map((list) => (Array.isArray(body[list]) ? (body[list] as unknown[]) : []));
  const total = lists.reduce((sum, l) => sum + l.length, 0);
  // Checked before reading the rows, so that an oversized request costs nothing more.
  if (total > MAX_ROWS) {
    whole('sales', 'INVALID_VALUE', null);
    throw invalid(errors);
  }
  if (total === 0 && errors.length === 0) whole('sales', 'MISSING_VALUE', null);

  const today = toTokyoDate(ctx.now());
  const seen = new Set<string>();
  const rows = LISTS.flatMap((list, i) => readRows(lists[i]!, list, today, seen, errors));
  return { isDemo: body.isDemo as boolean, rows, errors };
}

async function record(
  db: PoolClient,
  ctx: AppContext,
  { isDemo, rows, errors }: ReturnType<typeof readRecording>,
  githubId: string,
) {
  // The lock every writer of sales takes: the states read below stay true until commit.
  await lockSaleWrites(db);
  await checkPlatforms(db, rows, errors);
  const wanted = rows.flatMap((r) => r.cardId ?? []);
  const { rows: cards } = await db.query<{ id: string }>('SELECT id FROM card_prints WHERE id = ANY($1)', [wanted]);
  const known = new Set(cards.map((c) => c.id));
  for (const { list, row, cardId } of rows) {
    if (cardId !== null && !known.has(cardId) && errors.length < MAX_DETAILS) {
      errors.push({ list: list!, row, ...fieldError('cardId', 'UNKNOWN_CARD', cardId) });
    }
  }
  if (errors.length > 0) throw invalid(errors);

  const states = await listingStates(db, rows);
  const taken = rows.flatMap(({ list, row }, i) => (states[i]!.state === 'new' ? [] : [{ list, row, ...states[i]! }]));
  if (taken.length > 0) {
    throw new ApiError('DUPLICATE_LISTING', 'Some listings were recorded or resolved since the check', taken);
  }

  const now = ctx.now();
  const catalogue = await loadCatalogue(db);
  const names = buildCardNameIndex(await loadNamedCards(db));
  const count = (list: List) => rows.filter((r) => r.list === list).length;
  const counts = { acceptedRows: count('sales'), reviewRows: count('reviews'), rejectedRows: count('dismissed') };
  const batch = await db.query<{ id: string }>(
    `INSERT INTO import_batches (source, is_demo, status, total_rows, accepted_rows, review_rows, rejected_rows,
                                 created_at)
     VALUES ('paste', $1, 'completed', $2, $3, $4, $5, $6) RETURNING id`,
    [isDemo, rows.length, counts.acceptedRows, counts.reviewRows, counts.rejectedRows, now],
  );
  const id = batch.rows[0]!.id;
  const sales = rows.filter((r) => r.list === 'sales').map((r): NewSale => ({
    cardPrintId: r.cardId!,
    gradingCompany: r.grade!.company,
    grade: r.grade!.grade,
    platformId: r.platformId,
    listingId: r.listingId,
    url: listingUrl(r.platformId, r.listingId),
    priceJpy: r.priceJpy,
    soldOn: r.soldOn!,
    soldOnApprox: r.soldOnApprox,
    title: r.title,
    isDemo,
    importBatchId: id,
  }));
  const reviews = rows.filter((r) => r.list !== 'sales').map((r) => toReview(r, catalogue, names, isDemo));
  const inserted = await insertSales(db, sales);
  const queued = await insertReviews(db, reviews, id, now);
  // Only a writer that ignores the lock could cause this.
  if (inserted.length !== sales.length || queued !== reviews.length) {
    throw new ApiError('DUPLICATE_LISTING', 'Listings changed while recording; nothing was written');
  }
  await audit(db, githubId, 'paste.create', `import:${id}`, now);
  return {
    id,
    source: 'paste',
    fileName: null,
    isDemo,
    dryRun: false,
    status: 'completed',
    totalRows: rows.length,
    ...counts,
    errorRows: 0,
    rowErrors: [],
    ignoredColumns: [],
    createdAt: isoSeconds(now),
  };
}

export function registerPasteRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.post('/pastes/preview', { bodyLimit: BODY_LIMIT }, async (request) =>
    envelope(ctx, await preview(ctx, request.body)));

  app.post('/pastes', { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const session = requireSession(request);
    const recording = readRecording(ctx, request.body);
    const result = await transaction(ctx.adminPool, (db) => record(db, ctx, recording, session.githubId));
    if (result.acceptedRows > 0) ctx.invalidateCatalogue();
    return reply.code(201).send(envelope(ctx, result));
  });
}
