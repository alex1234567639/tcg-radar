import type { FastifyInstance } from 'fastify';
import { selectCards } from '../core/card-list.ts';
import { findRate, type ExchangeRate } from '../core/currency.ts';
import { addDays, toTokyoDate } from '../core/dates.ts';
import { compareIds } from '../core/ids.ts';
import { compareGradeRefs, formatGradeToken, parseListQuery } from '../core/list-query.ts';
import { buildPriceLines } from '../core/price-line.ts';
import { rankMostTraded, rankMovers } from '../core/rankings.ts';
import { isLongEnoughToSuggest, searchCards, SUGGESTION_LIMIT, withoutGrade } from '../core/search.ts';
import { computeGradeStats, findOutliers, median } from '../core/stats.ts';
import type { StatsPeriod } from '../core/types.ts';
import { envelope, type AppContext } from '../http/context.ts';
import { ApiError } from '../http/errors.ts';
import { createCatalogueCache, type CardSummary, type Catalogue } from './catalogue.ts';
import { decodeCursor, encodeCursor, gradeParam, limitParam, param, periodParam, type Query } from './params.ts';
import { NEWEST_FIRST, querySales, saleRef, toApiSale, toApiStats, type SaleRow } from './sales.ts';

const RANKING_PERIOD = 30;
const MAX_QUERY_LENGTH = 100;
const MAX_ID = 9_223_372_036_854_775_807n;

export const RATE_ATTRIBUTION = { text: 'Rates By Exchange Rate API', url: 'https://www.exchangerate-api.com' };

/** 'high' or 'low' by sale id, judged over everything given, so pass the whole period. */
function outlierMarks(sales: readonly SaleRow[]): Map<string, 'high' | 'low'> {
  const outliers = findOutliers(sales) ?? [];
  if (outliers.length === 0) return new Map();
  const middle = median(sales.map((s) => s.priceJpy));
  return new Map(outliers.map((s) => [s.id, s.priceJpy > middle ? 'high' : 'low']));
}

export async function registerPublicRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const catalogue = createCatalogueCache(ctx);
  // Admin routes call ctx.invalidateCatalogue after writing.
  const invalidateOthers = ctx.invalidateCatalogue;
  ctx.invalidateCatalogue = () => {
    catalogue.clear();
    invalidateOthers();
  };

  const today = () => toTokyoDate(ctx.now());

  async function findCard(rawId: string): Promise<{ card: CardSummary; all: Catalogue }> {
    const all = await catalogue.get();
    const card = /^[1-9]\d{0,18}$/.test(rawId) && BigInt(rawId) <= MAX_ID ? all.cards.get(rawId) : undefined;
    if (!card) throw new ApiError('CARD_NOT_FOUND', 'No such card');
    return { card, all };
  }

  /** Sales of one card dated within the period, newest first. */
  function periodSales(cardId: string, company: string, grade: string, period: StatsPeriod): Promise<SaleRow[]> {
    const from = period === 'all' ? null : addDays(today(), 1 - period);
    return querySales(ctx, {
      where: 's.card_print_id = $3 AND s.grading_company = $4 AND s.grade = $5 AND ($6::date IS NULL OR s.sold_on >= $6)',
      params: [cardId, company, grade, from],
      tail: NEWEST_FIRST,
    });
  }

  app.get('/home', async () => {
    const [all, recent, window] = await Promise.all([
      catalogue.get(),
      querySales(ctx, { tail: `${NEWEST_FIRST} LIMIT 10` }),
      // The ranked period and the one before it.
      querySales(ctx, { where: 's.sold_on >= $3', params: [addDays(today(), 1 - 2 * RANKING_PERIOD)] }),
    ]);
    const options = { now: ctx.now(), period: RANKING_PERIOD } as const;
    // A card created a moment ago may not be in the cached catalogue yet.
    const known = window.filter((s) => all.cards.has(s.cardPrintId));
    const movers = rankMovers(known, { ...options, limit: 3 });
    const withCard = (m: (typeof movers.up)[number]) => ({ card: all.cards.get(m.cardPrintId)!, stats: toApiStats(m, known) });
    return envelope(ctx, {
      recentSales: recent
        .filter((s) => all.cards.has(s.cardPrintId))
        .map((s) => ({ card: all.cards.get(s.cardPrintId)!, sale: toApiSale(s) })),
      movers: { period: RANKING_PERIOD, up: movers.up.map(withCard), down: movers.down.map(withCard) },
      mostTraded: {
        period: RANKING_PERIOD,
        items: rankMostTraded(known, { ...options, limit: 5 }).map((t) => ({
          card: all.cards.get(t.cardPrintId)!,
          count: t.count,
          lastSoldOn: t.lastSoldOn,
        })),
      },
    });
  });

  /** The query string goes to parseListQuery unread: it reports bad values instead of failing. */
  async function listCards(url: string) {
    const at = url.indexOf('?');
    const { query, dropped } = parseListQuery(at < 0 ? '' : url.slice(at + 1));
    const all = await catalogue.get();
    const keywordIds = query.q === '' ? null : new Set(searchCards(all.searchIndex, query.q).map((h) => h.cardId));
    return { query, dropped, all, result: selectCards(all.listCards, query, keywordIds) };
  }

  app.get('/cards', async (request) => {
    const { query, dropped, all, result } = await listCards(request.url);
    return envelope(ctx, {
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      pageCount: result.pageCount,
      sort: query.sort,
      columns: result.columns.map(formatGradeToken),
      items: result.rows.map((row) => ({
        card: all.cards.get(row.cardId)!,
        cells: row.cells.map((cell) => ({ ...cell, grade: formatGradeToken(cell.grade) })),
        count180: row.count180,
      })),
      droppedParams: dropped,
      suggestedQuery: result.total === 0 && query.q !== '' ? withoutGrade(query.q) : null,
    });
  });

  app.get('/cards/count', async (request) => {
    const { result } = await listCards(request.url);
    return envelope(ctx, { total: result.total });
  });

  app.get<{ Params: { id: string } }>('/cards/:id', async (request) => {
    const { card, all } = await findCard(request.params.id);
    const others = [...all.cards.values()]
      .filter((c) => c.cardNumber === card.cardNumber && c.id !== card.id)
      .sort((a, b) => compareIds(a.id, b.id))
      .map((c) => ({ id: c.id, rarity: c.rarity }));
    const one = await querySales(ctx, { where: 's.card_print_id = $3', params: [card.id], tail: 'LIMIT 1' });
    return envelope(ctx, { card, otherRarities: others, hasSales: one.length > 0 });
  });

  app.get<{ Params: { id: string }; Querystring: Query }>('/cards/:id/stats', async (request) => {
    const { card } = await findCard(request.params.id);
    const period = periodParam(request.query);
    const sales = await querySales(ctx, { where: 's.card_print_id = $3', params: [card.id], tail: NEWEST_FIRST });
    const groups = new Map<string, SaleRow[]>();
    for (const s of sales) {
      const key = formatGradeToken({ company: s.gradingCompany, grade: s.grade });
      const list = groups.get(key);
      if (list) list.push(s);
      else groups.set(key, [s]);
    }
    const grades = [...groups.values()]
      // Newest first, so the first of each group is its last sale of any time.
      .map((list) => ({ list, last: list[0]! }))
      .sort((a, b) =>
        compareGradeRefs(
          { company: a.last.gradingCompany, grade: a.last.grade },
          { company: b.last.gradingCompany, grade: b.last.grade },
        ))
      .map(({ list, last }) => ({
        stats: toApiStats(computeGradeStats(list, last, { now: ctx.now(), period }), list),
        lastSale: saleRef(last),
      }));
    return envelope(ctx, { period, grades });
  });

  app.get<{ Params: { id: string }; Querystring: Query }>('/cards/:id/sales', async (request) => {
    const { card } = await findCard(request.params.id);
    const { company, grade } = gradeParam(request.query);
    const token = formatGradeToken({ company, grade });
    const period = periodParam(request.query);
    const limit = limitParam(request.query, 20, 50);
    const rawCursor = param(request.query, 'cursor');
    let cursor = rawCursor === null ? null : decodeCursor(rawCursor);
    // A cursor belongs to one grade and period; with another the list starts over.
    if (cursor && (cursor.grade !== token || cursor.period !== String(period))) cursor = null;

    const sales = await periodSales(card.id, company, grade, period);
    const marks = outlierMarks(sales);
    const after = cursor
      ? sales.filter((s) => s.soldOn < cursor.soldOn || (s.soldOn === cursor.soldOn && compareIds(s.id, cursor.id) < 0))
      : sales;
    const page = after.slice(0, limit);
    const last = page.at(-1);
    return envelope(ctx, {
      total: sales.length,
      items: page.map((s) => ({ sale: toApiSale(s), outlier: marks.get(s.id) ?? null })),
      nextCursor: after.length > page.length && last
        ? encodeCursor({ soldOn: last.soldOn, id: last.id, grade: token, period: String(period) })
        : null,
    });
  });

  app.get<{ Params: { id: string }; Querystring: Query }>('/cards/:id/chart', async (request) => {
    const { card } = await findCard(request.params.id);
    const refs = [gradeParam(request.query)];
    if (param(request.query, 'compare') !== null) {
      const other = gradeParam(request.query, 'compare');
      if (other.company === refs[0]!.company) {
        throw new ApiError('INVALID_PARAMETER', 'compare must be a grade of the other company');
      }
      refs.push(other);
    }
    const period = periodParam(request.query);
    const groups = await Promise.all(refs.map((r) => periodSales(card.id, r.company, r.grade, period)));
    const { from, to, lineUnit, lines } = buildPriceLines(groups, { now: ctx.now(), period });
    return envelope(ctx, {
      from,
      to,
      lineUnit,
      series: refs.map((ref, i) => {
        const marks = outlierMarks(groups[i]!);
        return {
          grade: formatGradeToken(ref),
          // Oldest first.
          points: groups[i]!.toReversed().map((s) => ({
            saleId: s.id,
            soldOn: s.soldOn,
            soldOnApprox: s.soldOnApprox,
            priceJpy: s.priceJpy,
            platform: { id: s.platform, name: s.platformName },
            outlier: marks.get(s.id) ?? null,
          })),
          line: lines[i]!,
        };
      }),
    });
  });

  app.get<{ Querystring: Query }>('/search/suggestions', async (request) => {
    const q = param(request.query, 'q') ?? '';
    if (q.length > MAX_QUERY_LENGTH) throw new ApiError('INVALID_PARAMETER', `q must be at most ${MAX_QUERY_LENGTH} characters`);
    if (!isLongEnoughToSuggest(q)) return envelope(ctx, { total: 0, items: [] });
    const all = await catalogue.get();
    const hits = searchCards(all.searchIndex, q);
    return envelope(ctx, {
      total: hits.length,
      items: hits.slice(0, SUGGESTION_LIMIT).map((h) => ({ card: all.cards.get(h.cardId)!, matches: h.matches })),
    });
  });

  app.get('/rates', async () => {
    const { rows } = await ctx.pool.query<Omit<ExchangeRate, 'rate'> & { rate: string }>(
      `SELECT DISTINCT ON (quote_currency, source = 'demo')
              quote_currency AS quote, rate_date AS "rateDate", rate, source
         FROM exchange_rates
        WHERE rate_date <= $1
        ORDER BY quote_currency, source = 'demo', rate_date DESC`,
      [today()],
    );
    const rates = rows.map((r) => ({ ...r, rate: Number(r.rate) }));
    const current = (quote: 'TWD' | 'USD') => {
      const found = findRate(rates, { quote, on: today(), dataset: ctx.config.dataset });
      return found && { rate: found.rate, date: found.rateDate, ageDays: found.ageDays, isDemo: found.isDemo };
    };
    return envelope(ctx, {
      base: 'JPY',
      rates: { TWD: current('TWD'), USD: current('USD') },
      attribution: RATE_ATTRIBUTION,
    });
  });
}
