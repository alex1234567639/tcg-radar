import type { Pool, PoolClient } from 'pg';
import { buildCatalogue, type CardCatalogue } from '../core/card-number.ts';
import { formatGradeToken } from '../core/list-query.ts';
import type { NamedCard } from '../core/suggest-cards.ts';
import type { CardPrint, GradingCompany } from '../core/types.ts';

export async function transaction<T>(pool: Pool, work: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    db.release();
    return result;
  } catch (error) {
    // A connection that cannot roll back is discarded, not returned to the pool.
    await db.query('ROLLBACK').then(() => db.release(), () => db.release(true));
    throw error;
  }
}

/**
 * Held until the transaction ends by everything that adds sales. Without it two imports inserting the
 * same listings in a different order can deadlock, and "does this listing exist" could go stale.
 */
export async function lockSaleWrites(db: PoolClient): Promise<void> {
  await db.query("SELECT pg_advisory_xact_lock(hashtext('tcg_radar.sale_writes'))");
}

export async function audit(db: PoolClient, githubId: string, action: string, target: string, at: Date): Promise<void> {
  await db.query(
    'INSERT INTO admin_audit_log (created_at, github_id, action, target) VALUES ($1, $2, $3, $4)',
    [at, githubId, action, target],
  );
}

export async function loadCatalogue(db: PoolClient | Pool): Promise<CardCatalogue> {
  const { rows } = await db.query<CardPrint>(
    `SELECT id, game, card_number AS "cardNumber", rarity, other_rarities AS "otherRarities"
     FROM card_prints WHERE game = 'yugioh'`,
  );
  return buildCatalogue(rows);
}

/** Every card with the names a title can be matched against. */
export async function loadNamedCards(db: PoolClient | Pool): Promise<NamedCard[]> {
  const { rows } = await db.query(
    `SELECT c.id, c.card_number, c.rarity, zh.name AS zh, ja.name AS ja, en.name AS en,
            ARRAY(SELECT a.alias FROM card_aliases a WHERE a.card_print_id = c.id ORDER BY a.id) AS aliases
     FROM card_prints c
     LEFT JOIN card_names zh ON zh.card_print_id = c.id AND zh.locale = 'zh-TW'
     LEFT JOIN card_names ja ON ja.card_print_id = c.id AND ja.locale = 'ja'
     LEFT JOIN card_names en ON en.card_print_id = c.id AND en.locale = 'en'
     WHERE c.game = 'yugioh' ORDER BY c.id`,
  );
  return rows.map((r) => ({
    id: r.id,
    cardNumber: r.card_number,
    rarity: r.rarity,
    names: { 'zh-TW': r.zh, ja: r.ja, en: r.en },
    aliases: r.aliases,
  }));
}

export interface CardSummary {
  id: string;
  cardNumber: string;
  series: number;
  rarity: string;
  names: { 'zh-TW': string | null; ja: string | null; en: string | null };
  plateGlyph: string | null;
  image: { url: string; source: string; sourceUrl: string | null } | null;
}

export async function cardSummaries(db: PoolClient | Pool, ids: readonly string[]): Promise<Map<string, CardSummary>> {
  if (ids.length === 0) return new Map();
  const { rows } = await db.query(
    `SELECT c.id, c.card_number, c.era, c.rarity, zh.name AS zh, ja.name AS ja, en.name AS en,
            coalesce(c.plate_glyph, left(zh.name, 1)) AS glyph, i.storage_key, i.source, i.source_url
     FROM card_prints c
     LEFT JOIN card_names zh ON zh.card_print_id = c.id AND zh.locale = 'zh-TW'
     LEFT JOIN card_names ja ON ja.card_print_id = c.id AND ja.locale = 'ja'
     LEFT JOIN card_names en ON en.card_print_id = c.id AND en.locale = 'en'
     LEFT JOIN public_card_images i ON i.card_print_id = c.id
     WHERE c.id = ANY($1)`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id, {
    id: r.id,
    cardNumber: r.card_number,
    series: r.era,
    rarity: r.rarity,
    names: { 'zh-TW': r.zh, ja: r.ja, en: r.en },
    plateGlyph: r.glyph,
    image: r.storage_key === null
      ? null
      : { url: `/media/${r.storage_key}`, source: r.source, sourceUrl: r.source_url },
  }]));
}

export async function readSale(db: PoolClient, id: string) {
  const { rows } = await db.query(
    `SELECT s.*, p.name AS platform_name FROM sales s JOIN platforms p ON p.id = s.platform_id WHERE s.id = $1`,
    [id],
  );
  return toSale(rows[0]!);
}

/** A row of `sales` with the name of its platform. */
export function toSale(r: Record<string, any>) {
  return {
    id: r.id as string,
    cardId: r.card_print_id as string,
    grade: formatGradeToken({ company: r.grading_company as GradingCompany, grade: r.grade }),
    priceJpy: r.price_jpy as number,
    soldOn: r.sold_on as string,
    soldOnApprox: r.sold_on_approx as boolean,
    platform: { id: r.platform_id as string, name: r.platform_name as string },
    url: r.url as string,
    linkStatus: r.link_status as string,
    isDemo: r.is_demo as boolean,
  };
}

export interface NewSale {
  cardPrintId: string;
  gradingCompany: GradingCompany;
  grade: string;
  platformId: string;
  listingId: string;
  url: string;
  priceJpy: number;
  soldOn: string;
  soldOnApprox: boolean;
  title: string | null;
  isDemo: boolean;
  importBatchId: string | null;
}

/** Listings that already have a sale are left out of the result instead of raising. */
export async function insertSales(db: PoolClient, sales: readonly NewSale[]) {
  if (sales.length === 0) return [];
  const { rows } = await db.query<{ id: string; platform_id: string; listing_id: string }>(
    `INSERT INTO sales (card_print_id, grading_company, grade, platform_id, listing_id, url, price_jpy,
                        sold_on, sold_on_approx, title, is_demo, import_batch_id)
     SELECT "cardPrintId", "gradingCompany", grade, "platformId", "listingId", url, "priceJpy",
            "soldOn", "soldOnApprox", title, "isDemo", "importBatchId"
     FROM jsonb_to_recordset($1::jsonb) AS r(
       "cardPrintId" bigint, "gradingCompany" text, grade text, "platformId" text, "listingId" text,
       url text, "priceJpy" integer, "soldOn" date, "soldOnApprox" boolean,
       title text, "isDemo" boolean, "importBatchId" bigint)
     ON CONFLICT (platform_id, listing_id) DO NOTHING
     RETURNING id, platform_id, listing_id`,
    [JSON.stringify(sales)],
  );
  return rows;
}

export interface NewReview {
  platformId: string;
  listingId: string;
  url: string;
  priceJpy: number;
  soldOn: string;
  soldOnApprox: boolean;
  title: string;
  isDemo: boolean;
  verdict: 'needs_review' | 'rejected';
  reasons: readonly string[];
  parsed: object;
  /** 'dismissed' records a listing the owner does not want to be shown again. */
  status: 'pending' | 'dismissed';
}

/** Returns how many were written: a listing that is already pending is left out. */
export async function insertReviews(
  db: PoolClient,
  reviews: readonly NewReview[],
  importBatchId: string,
  at: Date,
): Promise<number> {
  if (reviews.length === 0) return 0;
  const { rowCount } = await db.query(
    `INSERT INTO review_queue (import_batch_id, is_demo, verdict, reasons, title, platform_id, listing_id,
                               url, price_jpy, sold_on, sold_on_approx, parsed, status, created_at, resolved_at)
     SELECT $2, "isDemo", verdict, ARRAY(SELECT jsonb_array_elements_text(reasons)), title, "platformId",
            "listingId", url, "priceJpy", "soldOn", "soldOnApprox", parsed, status, $3,
            CASE WHEN status = 'dismissed' THEN $3::timestamptz END
     FROM jsonb_to_recordset($1::jsonb) AS r(
       "isDemo" boolean, verdict text, reasons jsonb, title text, "platformId" text, "listingId" text,
       url text, "priceJpy" integer, "soldOn" date, "soldOnApprox" boolean, parsed jsonb, status text)
     ON CONFLICT (platform_id, listing_id) WHERE status = 'pending' DO NOTHING`,
    [JSON.stringify(reviews), importBatchId, at],
  );
  return rowCount ?? 0;
}
