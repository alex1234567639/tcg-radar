export type Game = 'yugioh' | 'pokemon' | 'onepiece';
export type Rarity = 'relief' | 'holographic';
export type GradingCompany = 'PSA' | 'ARS';

/** Grade label exactly as printed, e.g. '10+', '10', '8.5'. Never a number: ARS 10+ and 10 differ. */
export type Grade = string;

/** Platform id such as 'example_market'. Open-ended: the list lives in the database. */
export type Platform = string;

/** Calendar date 'YYYY-MM-DD' in Asia/Tokyo. */
export type TokyoDate = string;

/**
 * Whether the same card number was also printed in a rarity other than the one on this record,
 * including rarities the site does not track.
 */
export type OtherRarities = 'none' | 'exist' | 'unknown';

export interface CardPrint {
  id: string;
  game: Game;
  cardNumber: string;
  rarity: Rarity;
  otherRarities: OtherRarities;
}

export interface Sale {
  id: string;
  cardPrintId: string;
  gradingCompany: GradingCompany;
  grade: Grade;
  platform: Platform;
  listingId: string;
  url: string;
  priceJpy: number;
  soldOn: TokyoDate;
  isDemo: boolean;
}

export type RejectReason =
  | 'NOT_ACTUALLY_GRADED'
  | 'LOT'
  | 'COUNTERFEIT_OR_REPRINT'
  | 'NON_JAPANESE_EDITION'
  | 'UNSUPPORTED_GRADING_COMPANY'
  | 'NOT_A_CARD';

export type ReviewReason =
  | 'GRADING_COMPANY_NOT_FOUND'
  | 'MULTIPLE_GRADING_COMPANIES'
  | 'GRADE_NOT_FOUND'
  | 'MULTIPLE_GRADES'
  | 'GRADE_AMBIGUOUS'
  | 'GRADE_INVALID_FOR_COMPANY'
  | 'GRADE_QUALIFIER'
  | 'POSSIBLY_NOT_GRADED'
  | 'POSSIBLE_LOT'
  | 'POSSIBLE_REPRINT'
  | 'POSSIBLE_NON_JAPANESE'
  | 'CARD_NUMBER_NOT_FOUND'
  | 'CARD_NUMBER_UNCERTAIN'
  | 'CARD_NUMBER_UNKNOWN'
  | 'MULTIPLE_CARD_NUMBERS'
  | 'MULTIPLE_RARITIES'
  | 'RARITY_NOT_STATED'
  | 'RARITY_MISMATCH'
  | 'RARITY_CONFLICT'
  | 'OTHER_RARITY_STATED'
  // Found by checkCardName, which knows the names in the catalogue.
  | 'CARD_NAME_MISMATCH'
  | 'MULTIPLE_CARD_NAMES'
  // Not found by the parser: the site owner put a clear title aside, or deleted the sale.
  | 'HELD_BY_OWNER'
  | 'DELETED_BY_OWNER';

export type ReasonCode = RejectReason | ReviewReason;

interface ParsedFields {
  normalizedTitle: string;
  gradingCompany: GradingCompany | null;
  grade: Grade | null;
  cardNumber: string | null;
  rarity: Rarity | null;
  cardPrintId: string | null;
}

export type ParseResult =
  | {
      verdict: 'accepted';
      reasons: readonly [];
      normalizedTitle: string;
      gradingCompany: GradingCompany;
      grade: Grade;
      cardNumber: string;
      rarity: Rarity;
      cardPrintId: string;
    }
  | (ParsedFields & { verdict: 'needs_review'; reasons: readonly ReviewReason[] })
  | (ParsedFields & { verdict: 'rejected'; reasons: readonly RejectReason[] });

export type StatsPeriod = 7 | 30 | 90 | 180 | 'all';

export interface StatsGroup {
  cardPrintId: string;
  gradingCompany: GradingCompany;
  grade: Grade;
}

export type ChangeUnavailableReason = 'low_sample' | 'previous_low_sample' | 'no_previous_period';

export type MedianChange =
  | { available: true; pct: number; previousMedianJpy: number; previousCount: number }
  | { available: false; reason: ChangeUnavailableReason; previousCount: number | null };

export interface GradeStats extends StatsGroup {
  period: StatsPeriod;
  /** Inclusive Tokyo dates; `from` is null for 'all'. */
  from: TokyoDate | null;
  to: TokyoDate;
  count: number;
  lowSample: boolean;
  latest: { saleId: string; priceJpy: number; soldOn: TokyoDate } | null;
  medianJpy: number | null;
  meanJpy: number | null;
  minJpy: number | null;
  maxJpy: number | null;
  outlierStatus: 'evaluated' | 'insufficient_sample';
  outlierSaleIds: readonly string[];
  /** Null when outliers were not evaluated, so it is never mistaken for a checked value. */
  meanExcludingOutliersJpy: number | null;
  change: MedianChange;
  /** True if any sale in this or the previous period is demo data. */
  includesDemo: boolean;
}
