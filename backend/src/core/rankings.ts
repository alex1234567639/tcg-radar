import { compareIds } from './ids.ts';
import { compareGradeRefs } from './list-query.ts';
import { computeAllGradeStats } from './stats.ts';
import type { GradeStats, MedianChange, Sale, StatsPeriod, TokyoDate } from './types.ts';

export interface RankingOptions {
  now: Date;
  /** 'all' has no previous period, so it cannot rank changes. */
  period: Exclude<StatsPeriod, 'all'>;
  limit: number;
}

export type Mover = GradeStats & { change: Extract<MedianChange, { available: true }> };

export interface MostTraded {
  cardPrintId: string;
  /** Sales of the card in the period, all companies and grades. A count only: prices are never combined. */
  count: number;
  lastSoldOn: TokyoDate;
  includesDemo: boolean;
}

const isMover = (s: GradeStats): s is Mover => s.change.available && s.change.pct !== 0;

/**
 * Largest rises and falls of the median, one entry per card, company and grade.
 * Groups that stats.ts gives no change for (fewer than 3 sales in either period) are left out, as is 0%.
 */
export function rankMovers(sales: readonly Sale[], options: RankingOptions): { up: Mover[]; down: Mover[] } {
  const movers = computeAllGradeStats(sales, options).filter(isMover);
  const rank = (sign: 1 | -1): Mover[] =>
    movers
      .filter((m) => m.change.pct * sign > 0)
      .sort((a, b) =>
        (b.change.pct - a.change.pct) * sign ||
        b.count - a.count ||
        compareIds(a.cardPrintId, b.cardPrintId) ||
        compareGradeRefs(
          { company: a.gradingCompany, grade: a.grade },
          { company: b.gradingCompany, grade: b.grade },
        ))
      .slice(0, options.limit);
  return { up: rank(1), down: rank(-1) };
}

/** Ties: the card sold more recently, then the smaller id. */
export function rankMostTraded(sales: readonly Sale[], options: RankingOptions): MostTraded[] {
  const cards = new Map<string, MostTraded>();
  for (const s of computeAllGradeStats(sales, options)) {
    if (!s.latest) continue;
    const card = cards.get(s.cardPrintId);
    if (!card) {
      const { cardPrintId, count, includesDemo } = s;
      cards.set(cardPrintId, { cardPrintId, count, lastSoldOn: s.latest.soldOn, includesDemo });
      continue;
    }
    card.count += s.count;
    if (s.latest.soldOn > card.lastSoldOn) card.lastSoldOn = s.latest.soldOn;
  }
  return [...cards.values()]
    .sort((a, b) =>
      b.count - a.count ||
      (a.lastSoldOn === b.lastSoldOn ? 0 : a.lastSoldOn > b.lastSoldOn ? -1 : 1) ||
      compareIds(a.cardPrintId, b.cardPrintId))
    .slice(0, options.limit);
}
