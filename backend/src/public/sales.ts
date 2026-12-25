import type { Pool } from 'pg';
import type { AppContext } from '../http/context.ts';
import { toTokyoDate } from '../core/dates.ts';
import { formatGradeToken } from '../core/list-query.ts';
import type { GradeStats, Sale } from '../core/types.ts';

export interface SaleRow extends Sale {
  platformName: string;
  soldOnApprox: boolean;
  linkStatus: 'unknown' | 'alive' | 'dead';
}

/**
 * The only way public code reads sales, so that the dataset and the no-future-dates rule cannot be
 * forgotten. `where` uses $3 onwards; `tail` is ORDER BY / LIMIT.
 */
export async function querySales(
  ctx: AppContext,
  { where = 'true', params = [], tail = '' }: { where?: string; params?: unknown[]; tail?: string } = {},
  db: Pool = ctx.pool,
): Promise<SaleRow[]> {
  const { rows } = await db.query<SaleRow>(
    `SELECT s.id, s.card_print_id AS "cardPrintId", s.grading_company AS "gradingCompany", s.grade,
            s.platform_id AS platform, p.name AS "platformName", s.listing_id AS "listingId", s.url,
            s.price_jpy AS "priceJpy", s.sold_on AS "soldOn", s.sold_on_approx AS "soldOnApprox",
            s.is_demo AS "isDemo",
            s.link_status AS "linkStatus"
       FROM sales s
       JOIN platforms p ON p.id = s.platform_id
       JOIN card_prints c ON c.id = s.card_print_id AND c.game = 'yugioh'
      WHERE s.is_demo = $1 AND s.sold_on <= $2 AND (${where})
      ${tail}`,
    [ctx.config.dataset === 'demo', toTokyoDate(ctx.now()), ...params],
  );
  return rows;
}

export const NEWEST_FIRST = 'ORDER BY s.sold_on DESC, s.id DESC';

export function toApiSale(row: SaleRow) {
  return {
    id: row.id,
    cardId: row.cardPrintId,
    grade: formatGradeToken({ company: row.gradingCompany, grade: row.grade }),
    priceJpy: row.priceJpy,
    soldOn: row.soldOn,
    soldOnApprox: row.soldOnApprox,
    platform: { id: row.platform, name: row.platformName },
    url: row.url,
    linkStatus: row.linkStatus,
    isDemo: row.isDemo,
  };
}

export const saleRef = (row: SaleRow) =>
  ({ saleId: row.id, priceJpy: row.priceJpy, soldOn: row.soldOn, soldOnApprox: row.soldOnApprox });

/** `sales` must hold the latest sale of the statistics, whose date may be approximate. */
export function toApiStats({ cardPrintId: _, gradingCompany, grade, latest, ...rest }: GradeStats, sales: readonly SaleRow[]) {
  return {
    grade: formatGradeToken({ company: gradingCompany, grade }),
    ...rest,
    latest: latest && { ...latest, soldOnApprox: sales.find((s) => s.id === latest.saleId)!.soldOnApprox },
  };
}
