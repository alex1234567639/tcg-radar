import { compareIds } from './ids.ts';
import { GRADE_BUTTONS, gradeColumns, LIST_PAGE_SIZE } from './list-query.ts';
import type { GradeRef, ListQuery, ListSort, Series } from './list-query.ts';
import { LOW_SAMPLE_BELOW } from './stats.ts';
import type { Grade, GradingCompany, Rarity, TokyoDate } from './types.ts';

export interface GradeSummary {
  company: GradingCompany;
  grade: Grade;
  /** The most recent sale, however old. */
  latest: { saleId: string; priceJpy: number; soldOn: TokyoDate };
  /** Sales in the last 180 days. */
  count180: number;
}

export interface ListCard {
  id: string;
  cardNumber: string;
  series: Series;
  rarity: Rarity;
  /** Only grades that have been sold, each once, all from one dataset. */
  grades: readonly GradeSummary[];
}

export interface CardListRow {
  cardId: string;
  /** Same order and length as `columns`. */
  cells: { grade: GradeRef; latest: GradeSummary['latest'] | null; count180: number; lowSample: boolean }[];
  /** All companies and grades, including those without a column. */
  count180: number;
}

export interface CardListResult {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  columns: GradeRef[];
  rows: CardListRow[];
}

const RARITY_ORDER: readonly Rarity[] = ['relief', 'holographic'];

const findGrade = (card: ListCard, ref: GradeRef): GradeSummary | undefined =>
  card.grades.find((g) => g.company === ref.company && g.grade === ref.grade);

const isLowGrade = (ref: GradeRef): boolean =>
  GRADE_BUTTONS.some((b) => b.andBelow && b.company === ref.company && b.grades.includes(ref.grade));

function hasRequiredSale(card: ListCard, query: ListQuery): boolean {
  if (query.grades.length > 0) return query.grades.some((ref) => findGrade(card, ref));
  return query.company === null || card.grades.some((g) => g.company === query.company);
}

function isInPriceRange(card: ListCard, columns: readonly GradeRef[], { minJpy, maxJpy }: ListQuery): boolean {
  if (minJpy === null && maxJpy === null) return true;
  return columns.some((ref) => {
    const price = findGrade(card, ref)?.latest.priceJpy;
    return price !== undefined && price >= (minJpy ?? 0) && price <= (maxJpy ?? Infinity);
  });
}

/** What the card is sorted by, larger first; null sorts last. */
function sortValue(card: ListCard, columns: readonly GradeRef[], sort: ListSort): number | null {
  if (sort === 'count') return totalCount(card);
  if (sort === 'recent') {
    const days = columns.flatMap((ref) => findGrade(card, ref)?.latest.soldOn ?? []).map((d) => Date.parse(d));
    return days.length === 0 ? null : Math.max(...days);
  }
  const price = columns[0] && findGrade(card, columns[0])?.latest.priceJpy;
  if (price === undefined) return null;
  return sort === 'price-asc' ? -price : price;
}

const totalCount = (card: ListCard): number => card.grades.reduce((sum, g) => sum + g.count180, 0);

function compareCards(a: ListCard, b: ListCard): number {
  // Cards never sold come last among equals: DESIGN.md puts them at the end of every list.
  return Number(a.grades.length === 0) - Number(b.grades.length === 0) ||
    (a.cardNumber < b.cardNumber ? -1 : a.cardNumber > b.cardNumber ? 1 : 0) ||
    RARITY_ORDER.indexOf(a.rarity) - RARITY_ORDER.indexOf(b.rarity) ||
    compareIds(a.id, b.id);
}

/**
 * One page of GET /cards. `keywordIds` holds the ids found by the search, or is null without a keyword.
 *
 * Low grades (PSA 7.5 and ARS 7 downwards) are columns only if the filtered result has a sale of them,
 * while the price filter that makes the result looks at the columns. This is not circular: the filter
 * can use every possible column, because one without sales in the result cannot have let a card in.
 * So: filter first, then drop the unsold low grades, then sort by the columns that are left.
 */
export function selectCards(
  cards: readonly ListCard[],
  query: ListQuery,
  keywordIds: ReadonlySet<string> | null,
): CardListResult {
  const candidates = gradeColumns(query);
  const found = cards.filter((card) =>
    (keywordIds === null || keywordIds.has(card.id)) &&
    (query.series.length === 0 || query.series.includes(card.series)) &&
    (query.rarity.length === 0 || query.rarity.includes(card.rarity)) &&
    hasRequiredSale(card, query) &&
    isInPriceRange(card, candidates, query));

  // Empty only if nothing but low grades was chosen and none has a sale; then no card is listed either.
  const columns = candidates.filter((ref) => !isLowGrade(ref) || found.some((card) => findGrade(card, ref)));

  const sorted = found
    .map((card) => ({ card, value: sortValue(card, columns, query.sort) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        return Number(a.value === null) - Number(b.value === null) || compareCards(a.card, b.card);
      }
      return b.value - a.value || compareCards(a.card, b.card);
    });

  const start = (query.page - 1) * LIST_PAGE_SIZE;
  return {
    total: found.length,
    page: query.page,
    pageSize: LIST_PAGE_SIZE,
    pageCount: Math.ceil(found.length / LIST_PAGE_SIZE),
    columns,
    rows: sorted.slice(start, start + LIST_PAGE_SIZE).map(({ card }) => ({
      cardId: card.id,
      cells: columns.map((ref) => {
        const summary = findGrade(card, ref);
        const count180 = summary?.count180 ?? 0;
        return { grade: ref, latest: summary?.latest ?? null, count180, lowSample: count180 < LOW_SAMPLE_BELOW };
      }),
      count180: totalCount(card),
    })),
  };
}
