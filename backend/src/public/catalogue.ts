import type { AppContext } from '../http/context.ts';
import type { ListCard, GradeSummary } from '../core/card-list.ts';
import { addDays, toTokyoDate } from '../core/dates.ts';
import { buildSearchIndex, type NameLocale, type SearchIndex } from '../core/search.ts';
import type { GradingCompany, Rarity } from '../core/types.ts';
import type { Series } from '../core/list-query.ts';

export interface CardSummary {
  id: string;
  cardNumber: string;
  series: Series;
  rarity: Rarity;
  names: Record<NameLocale, string | null>;
  plateGlyph: string | null;
  image: { url: string; source: string; sourceUrl: string | null } | null;
}

export interface Catalogue {
  cards: ReadonlyMap<string, CardSummary>;
  listCards: readonly ListCard[];
  searchIndex: SearchIndex;
}

interface CardRecord {
  id: string;
  cardNumber: string;
  series: Series;
  rarity: Rarity;
  zh: string | null;
  ja: string | null;
  en: string | null;
  plateGlyph: string | null;
  storageKey: string | null;
  source: string | null;
  sourceUrl: string | null;
  aliases: string[];
}

interface SummaryRecord {
  cardId: string;
  company: GradingCompany;
  grade: string;
  saleId: string;
  priceJpy: number;
  soldOn: string;
  soldOnApprox: boolean;
  count180: number;
}

async function load(ctx: AppContext, today: string): Promise<Catalogue> {
  const [cardRows, summaryRows] = await Promise.all([
    ctx.pool.query<CardRecord>(
      `SELECT c.id, c.card_number AS "cardNumber", t.era AS series, c.rarity,
              zh.name AS zh, ja.name AS ja, en.name AS en,
              coalesce(c.plate_glyph, left(zh.name, 1)) AS "plateGlyph",
              i.storage_key AS "storageKey", i.source, i.source_url AS "sourceUrl",
              ARRAY(SELECT a.alias FROM card_aliases a WHERE a.card_print_id = c.id ORDER BY a.id) AS aliases
         FROM card_prints c
         JOIN sets t ON t.id = c.set_id
         LEFT JOIN card_names zh ON zh.card_print_id = c.id AND zh.locale = 'zh-TW'
         LEFT JOIN card_names ja ON ja.card_print_id = c.id AND ja.locale = 'ja'
         LEFT JOIN card_names en ON en.card_print_id = c.id AND en.locale = 'en'
         LEFT JOIN public_card_images i ON i.card_print_id = c.id
        WHERE c.game = 'yugioh'
        ORDER BY c.id`,
    ),
    // Latest sale of each card and grade (any time) and its number of sales in the last 180 days.
    ctx.pool.query<SummaryRecord>(
      `SELECT DISTINCT ON (card_print_id, grading_company, grade)
              card_print_id AS "cardId", grading_company AS company, grade,
              id AS "saleId", price_jpy AS "priceJpy", sold_on AS "soldOn", sold_on_approx AS "soldOnApprox",
              (count(*) FILTER (WHERE sold_on >= $3)
                 OVER (PARTITION BY card_print_id, grading_company, grade))::int AS count180
         FROM sales
        WHERE is_demo = $1 AND sold_on <= $2
        ORDER BY card_print_id, grading_company, grade, sold_on DESC, id DESC`,
      [ctx.config.dataset === 'demo', today, addDays(today, -179)],
    ),
  ]);

  const grades = new Map<string, GradeSummary[]>();
  for (const { cardId, company, grade, count180, ...latest } of summaryRows.rows) {
    const list = grades.get(cardId) ?? [];
    list.push({ company, grade, latest, count180 });
    grades.set(cardId, list);
  }

  const cards = new Map<string, CardSummary>();
  const listCards: ListCard[] = [];
  for (const r of cardRows.rows) {
    const { id, cardNumber, series, rarity } = r;
    cards.set(id, {
      id,
      cardNumber,
      series,
      rarity,
      names: { 'zh-TW': r.zh, ja: r.ja, en: r.en },
      plateGlyph: r.plateGlyph,
      image: r.storageKey === null ? null : { url: `/media/${r.storageKey}`, source: r.source!, sourceUrl: r.sourceUrl },
    });
    listCards.push({ id, cardNumber, series, rarity, grades: grades.get(id) ?? [] });
  }

  const searchIndex = buildSearchIndex(cardRows.rows.map((r) => {
    const names: Partial<Record<NameLocale, string>> = {};
    if (r.zh !== null) names['zh-TW'] = r.zh;
    if (r.ja !== null) names.ja = r.ja;
    if (r.en !== null) names.en = r.en;
    return {
      id: r.id,
      cardNumber: r.cardNumber,
      rarity: r.rarity,
      names,
      aliases: r.aliases,
      recentSaleCount: (grades.get(r.id) ?? []).reduce((sum, g) => sum + g.count180, 0),
    };
  }));

  return { cards, listCards, searchIndex };
}

/** Bounds staleness after writes from outside this process, such as the seed script. */
const TTL_MS = 30_000;

export interface CatalogueCache {
  get: () => Promise<Catalogue>;
  clear: () => void;
}

export function createCatalogueCache(ctx: AppContext): CatalogueCache {
  let cached: { today: string; expires: number; value: Promise<Catalogue> } | null = null;
  return {
    get() {
      // The 180-day counts move with the date even when nothing is written.
      const today = toTokyoDate(ctx.now());
      if (!cached || cached.today !== today || performance.now() >= cached.expires) {
        const entry = { today, expires: performance.now() + TTL_MS, value: load(ctx, today) };
        entry.value.catch(() => {
          if (cached === entry) cached = null;
        });
        cached = entry;
      }
      return cached.value;
    },
    // A load already running keeps serving its own callers but is not reused.
    clear() {
      cached = null;
    },
  };
}
