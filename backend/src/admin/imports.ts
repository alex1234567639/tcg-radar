import multipart from '@fastify/multipart';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { lookupPrints, parseCardNumber, type CardCatalogue } from '../core/card-number.ts';
import { importSalesCsv, MAX_ROW_ERRORS, type ImportRow, type RowError } from '../core/import-csv.ts';
import { parseTitle } from '../core/parse-title.ts';
import { envelope, type AppContext } from '../http/context.ts';
import { ApiError } from '../http/errors.ts';
import { requireSession } from './auth.ts';
import { audit, insertSales, loadCatalogue, lockSaleWrites, transaction, type NewSale } from './db.ts';
import {
  choice, encodeCursor, fieldError, invalid, isId, isListingId, isStorableUrl, page, type FieldError, type Query,
} from './input.ts';

export const MAX_CSV_BYTES = 5 * 1024 * 1024;

type ImportRowError = Omit<RowError, 'code'> & { code: RowError['code'] | 'UNKNOWN_CARD' };

interface Upload {
  text: string;
  fileName: string | null;
  isDemo: boolean;
  dryRun: boolean;
}

async function readUpload(request: FastifyRequest): Promise<Upload> {
  const fields = new Map<string, string>();
  let file: { bytes: Buffer; name: string } | null = null;
  // Anything unexpected refuses the whole request: a misspelt or lost dryRun would otherwise write.
  const errors: FieldError[] = [];
  const seen = new Set<string>();
  try {
    for await (const part of request.parts()) {
      const name = part.fieldname;
      const known = part.type === 'file' ? name === 'file' : name === 'isDemo' || name === 'dryRun';
      const problem = !known ? 'UNKNOWN_FIELD' : seen.has(name) ? 'DUPLICATE_FIELD' : null;
      seen.add(name);
      if (problem) {
        errors.push(fieldError(name, problem, null));
        if (part.type === 'file') part.file.resume();
      } else if (part.type === 'file') {
        file = { bytes: await part.toBuffer(), name: part.filename };
      } else if (part.valueTruncated) {
        errors.push(fieldError(name, 'TRUNCATED_VALUE', null));
      } else if (typeof part.value !== 'string') {
        errors.push(fieldError(name, 'INVALID_VALUE', null));
      } else {
        fields.set(name, part.value);
      }
    }
  } catch (error) {
    if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
      throw new ApiError('FILE_TOO_LARGE', `The CSV is larger than ${MAX_CSV_BYTES} bytes`);
    }
    throw new ApiError('INVALID_PARAMETER', 'Malformed multipart request');
  }

  if (errors.length > 0) throw invalid(errors);
  const flag = (name: string, fallback: string | null) => {
    const value = fields.get(name) ?? fallback;
    if (value !== 'true' && value !== 'false') {
      errors.push(fieldError(name, 'MISSING_VALUE', value));
    }
    return value === 'true';
  };
  const isDemo = flag('isDemo', null);
  const dryRun = flag('dryRun', 'false');
  if (!file) errors.push(fieldError('file', 'MISSING_VALUE', null));
  if (errors.length > 0 || !file) throw invalid(errors);
  return {
    // Bytes that are not UTF-8 become U+FFFD, which the importer reports as INVALID_ENCODING for that
    // row. NUL, which PostgreSQL cannot store, is treated the same way.
    text: new TextDecoder().decode(file.bytes).replaceAll('\0', '\uFFFD'),
    fileName: file.name.replace(/[\p{Cc}\p{Cs}]/gu, '').slice(0, 255) || null,
    isDemo,
    dryRun,
  };
}

const listingKey = (platform: string, listingId: string) => JSON.stringify([platform, listingId]);

async function existingListings(db: PoolClient, rows: readonly ImportRow[]): Promise<Set<string>> {
  const { rows: found } = await db.query<{ platform_id: string; listing_id: string }>(
    `WITH wanted AS (
       SELECT * FROM unnest($1::text[], $2::text[]) AS w(platform_id, listing_id)
     )
     SELECT platform_id, listing_id FROM sales JOIN wanted USING (platform_id, listing_id)
     UNION
     SELECT platform_id, listing_id FROM review_queue JOIN wanted USING (platform_id, listing_id)
     WHERE status = 'pending'`,
    [rows.map((r) => r.platform), rows.map((r) => r.listingId)],
  );
  return new Set(found.map((r) => listingKey(r.platform_id, r.listing_id)));
}

function findPrint(catalogue: CardCatalogue, card: NonNullable<ImportRow['card']>): string | null {
  const number = parseCardNumber(card.cardNumber);
  if (!number) return null;
  const prints = lookupPrints(catalogue, number).filter((p) => p.rarity === card.rarity);
  return prints.length === 1 ? prints[0]!.id : null;
}

/** Decides where every usable row goes. Nothing is written here. */
function sortRows(rows: readonly ImportRow[], existing: ReadonlySet<string>, catalogue: CardCatalogue, isDemo: boolean) {
  const sales: { row: ImportRow; sale: NewSale }[] = [];
  const reviews: { row: ImportRow; review: Record<string, unknown> & { verdict: string } }[] = [];
  // One error per row; rows are in file order, so the kept ones are the first.
  const errors: ImportRowError[] = [];
  let errorCount = 0;
  for (const row of rows) {
    const fail = (code: ImportRowError['code'], column: ImportRowError['column'], value: string) => {
      if (errorCount++ < MAX_ROW_ERRORS) {
        errors.push({ line: row.line, endLine: row.line, code, column, value: value.slice(0, 200) });
      }
    };
    // The core does not limit lengths, and its URL test is looser than the database's.
    if (!isListingId(row.listingId)) {
      fail('INVALID_LISTING_ID', 'listingId', row.listingId);
      continue;
    }
    if (!isStorableUrl(row.url)) {
      fail('INVALID_URL', 'url', row.url);
      continue;
    }
    if (existing.has(listingKey(row.platform, row.listingId))) {
      fail('DUPLICATE_LISTING', 'listingId', row.listingId);
      continue;
    }
    const common = {
      platformId: row.platform, listingId: row.listingId, url: row.url,
      priceJpy: row.priceJpy, soldOn: row.soldOn, title: row.title, isDemo,
    };
    if (row.card) {
      const cardPrintId = findPrint(catalogue, row.card);
      if (cardPrintId === null) fail('UNKNOWN_CARD', 'cardNumber', row.card.cardNumber);
      else {
        const { gradingCompany, grade } = row.card;
        sales.push({ row, sale: { ...common, cardPrintId, gradingCompany, grade, importBatchId: null } });
      }
      continue;
    }
    const result = parseTitle(row.title!, catalogue);
    if (result.verdict === 'accepted') {
      const { cardPrintId, gradingCompany, grade } = result;
      sales.push({ row, sale: { ...common, cardPrintId, gradingCompany, grade, importBatchId: null } });
    } else {
      const { gradingCompany, grade, cardNumber, rarity, cardPrintId } = result;
      reviews.push({
        row,
        review: {
          ...common,
          verdict: result.verdict,
          reasons: result.reasons,
          parsed: { gradingCompany, grade, cardNumber, rarity, cardPrintId },
        },
      });
    }
  }
  return { sales, reviews, errors, errorCount };
}

async function runImport(db: PoolClient, ctx: AppContext, upload: Upload, githubId: string) {
  await lockSaleWrites(db);
  const now = ctx.now();
  const platforms = await db.query<{ id: string }>('SELECT id FROM platforms WHERE is_active');
  const parsed = importSalesCsv(upload.text, {
    now,
    isDemo: upload.isDemo,
    knownPlatforms: platforms.rows.map((r) => r.id),
  });
  if (parsed.fileErrors.length > 0) throw invalid(parsed.fileErrors);

  const sorted = sortRows(
    parsed.rows,
    await existingListings(db, parsed.rows),
    await loadCatalogue(db),
    upload.isDemo,
  );
  const rowErrors: ImportRowError[] = [...parsed.rowErrors, ...sorted.errors]
    .sort((a, b) => a.line - b.line)
    .slice(0, MAX_ROW_ERRORS);
  const rejected = sorted.reviews.filter((r) => r.review.verdict === 'rejected').length;
  const summary = {
    id: null as string | null,
    source: 'csv',
    fileName: upload.fileName,
    isDemo: upload.isDemo,
    dryRun: upload.dryRun,
    status: 'completed',
    totalRows: parsed.totalRows,
    acceptedRows: sorted.sales.length,
    reviewRows: sorted.reviews.length - rejected,
    rejectedRows: rejected,
    errorRows: parsed.failedRowCount + sorted.errorCount,
    rowErrors,
    ignoredColumns: parsed.ignoredColumns,
    createdAt: isoSeconds(now),
  };
  if (upload.dryRun) return summary;

  const batch = await db.query<{ id: string }>(
    `INSERT INTO import_batches (source, file_name, is_demo, created_at) VALUES ('csv', $1, $2, $3) RETURNING id`,
    [upload.fileName, upload.isDemo, now],
  );
  const id = batch.rows[0]!.id;
  const inserted = await insertSales(db, sorted.sales.map(({ sale }) => ({ ...sale, importBatchId: id })));
  const reviews = await db.query(
    `INSERT INTO review_queue (import_batch_id, is_demo, verdict, reasons, title, platform_id, listing_id,
                               url, price_jpy, sold_on, parsed, created_at)
     SELECT $2, "isDemo", verdict, ARRAY(SELECT jsonb_array_elements_text(reasons)), title, "platformId",
            "listingId", url, "priceJpy", "soldOn", parsed, $3
     FROM jsonb_to_recordset($1::jsonb) AS r(
       "isDemo" boolean, verdict text, reasons jsonb, title text, "platformId" text, "listingId" text,
       url text, "priceJpy" integer, "soldOn" date, parsed jsonb)
     ON CONFLICT (platform_id, listing_id) WHERE status = 'pending' DO NOTHING`,
    [JSON.stringify(sorted.reviews.map((r) => r.review)), id, now],
  );
  // Only a writer that ignores the lock could cause this; fail the whole file instead of miscounting.
  if (inserted.length !== sorted.sales.length || reviews.rowCount !== sorted.reviews.length) {
    throw new ApiError('DUPLICATE_LISTING', 'Listings changed during the import; nothing was written');
  }
  await db.query(
    `UPDATE import_batches SET status = 'completed', total_rows = $2, accepted_rows = $3, review_rows = $4,
            rejected_rows = $5, error_rows = $6, row_errors = $7, ignored_columns = $8 WHERE id = $1`,
    [id, summary.totalRows, summary.acceptedRows, summary.reviewRows, summary.rejectedRows, summary.errorRows,
      JSON.stringify(rowErrors), summary.ignoredColumns],
  );
  await audit(db, githubId, 'import.create', `import:${id}`, now);
  return { ...summary, id };
}

const isoSeconds = (date: Date): string => date.toISOString().replace(/\.\d{3}Z$/, 'Z');

const toImport = (r: Record<string, any>) => ({
  id: r.id as string,
  source: r.source as string,
  fileName: r.file_name as string | null,
  isDemo: r.is_demo as boolean,
  dryRun: false,
  status: r.status as string,
  totalRows: r.total_rows as number,
  acceptedRows: r.accepted_rows as number,
  reviewRows: r.review_rows as number,
  rejectedRows: r.rejected_rows as number,
  errorRows: r.error_rows as number,
  ignoredColumns: r.ignored_columns as string[],
  createdAt: isoSeconds(r.created_at),
});

export async function registerImportRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // Passed on to busboy, though missing from the plugin's types: without it non-ASCII file names are
  // read as Latin-1.
  const uploadOptions = {
    defParamCharset: 'utf8',
    // A little above the three expected parts, so that extra ones can be named in the 422.
    limits: { fileSize: MAX_CSV_BYTES, files: 2, fields: 6, parts: 8, fieldSize: 100 },
  };
  await app.register(multipart, uploadOptions);

  app.post('/imports', async (request) => {
    const session = requireSession(request);
    const upload = await readUpload(request);
    const result = await transaction(ctx.adminPool, (db) => runImport(db, ctx, upload, session.githubId));
    if (!result.dryRun && result.acceptedRows > 0) ctx.invalidateCatalogue();
    return envelope(ctx, result);
  });

  app.get('/imports', async (request) => {
    const query = request.query as Query;
    const isDemo = choice(query, 'isDemo', ['true', 'false']);
    const { limit, after } = page(query);
    const { rows } = await ctx.adminPool.query(
      `SELECT * FROM import_batches
       WHERE ($1::boolean IS NULL OR is_demo = $1) AND ($2::bigint IS NULL OR id < $2)
       ORDER BY id DESC LIMIT $3`,
      [isDemo, after, limit + 1],
    );
    const items = rows.slice(0, limit).map(toImport);
    return envelope(ctx, { items, nextCursor: rows.length > limit ? encodeCursor(items.at(-1)!.id) : null });
  });

  app.get('/imports/:id', async (request) => {
    const { id } = request.params as { id: string };
    const row = isId(id)
      ? (await ctx.adminPool.query('SELECT * FROM import_batches WHERE id = $1', [id])).rows[0]
      : undefined;
    if (!row) throw new ApiError('NOT_FOUND', 'No such import');
    return envelope(ctx, { ...toImport(row), rowErrors: row.row_errors });
  });
}
