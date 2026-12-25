// Shapes from docs/API.md. Grades are tokens such as 'PSA-10' or 'ARS-10plus'.
import type { DroppedParam, ListSort } from '#core/list-query.ts'
import type { ReasonCode, MedianChange, OtherRarities, Rarity, StatsPeriod, TokyoDate, GradingCompany, Grade } from '#core/types.ts'

export type { DroppedParam, ListSort, ReasonCode, MedianChange, OtherRarities, Rarity, StatsPeriod, TokyoDate, GradingCompany }

export type GradeToken = string

export interface ApiMeta {
  isDemo: boolean
  today: TokyoDate
}

export interface ApiEnvelope<T> {
  meta: ApiMeta
  data: T
}

export type ApiErrorCode =
  | 'INVALID_PARAMETER' | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'CARD_NOT_FOUND' | 'NOT_FOUND'
  | 'DUPLICATE_LISTING' | 'ALREADY_RESOLVED' | 'FILE_TOO_LARGE' | 'VALIDATION_FAILED'
  | 'TOO_MANY_REQUESTS' | 'INTERNAL'
  | 'DUPLICATE_CARD' | 'CONFIRMATION_REQUIRED' | 'CARD_HAS_SALES' | 'CARD_CHANGED' | 'SALE_NOT_FOUND' | 'SALE_CHANGED' | 'PLAN_CHANGED'
  /** Added by the frontend: no readable answer from the API. */
  | 'UNAVAILABLE'

export interface ApiFailure {
  code: ApiErrorCode
  status: number
  details: unknown[]
}

export interface LocalizedNames {
  'zh-TW': string | null
  ja: string | null
  en: string | null
}

export interface CardImage {
  url: string
  source: string
  sourceUrl: string | null
}

export interface CardSummary {
  id: string
  cardNumber: string
  series: number
  rarity: Rarity
  names: LocalizedNames
  plateGlyph: string | null
  image: CardImage | null
}

export interface Platform {
  id: string
  name: string
}

export interface Sale {
  id: string
  cardId: string
  grade: GradeToken
  priceJpy: number
  soldOn: TokyoDate
  /** `soldOn` is only approximately known: write "約" with it. */
  soldOnApprox: boolean
  platform: Platform
  url: string
  linkStatus: 'unknown' | 'alive' | 'dead'
  isDemo: boolean
}

export interface LatestSale {
  saleId: string
  priceJpy: number
  soldOn: TokyoDate
  soldOnApprox: boolean
}

export interface GradeStats {
  grade: GradeToken
  period: StatsPeriod
  from: TokyoDate | null
  to: TokyoDate
  count: number
  lowSample: boolean
  latest: LatestSale | null
  medianJpy: number | null
  meanJpy: number | null
  minJpy: number | null
  maxJpy: number | null
  outlierStatus: 'evaluated' | 'insufficient_sample'
  outlierSaleIds: string[]
  meanExcludingOutliersJpy: number | null
  change: MedianChange
  includesDemo: boolean
}

// GET /home
export interface HomeData {
  recentSales: { card: CardSummary, sale: Sale }[]
  movers: {
    period: number
    up: { card: CardSummary, stats: GradeStats }[]
    down: { card: CardSummary, stats: GradeStats }[]
  }
  mostTraded: { period: number, items: { card: CardSummary, count: number, lastSoldOn: TokyoDate }[] }
}

// GET /cards
export interface ListCell {
  grade: GradeToken
  latest: LatestSale | null
  count180: number
  lowSample: boolean
}

export interface CardListData {
  total: number
  page: number
  pageSize: number
  pageCount: number
  sort: ListSort
  columns: GradeToken[]
  items: { card: CardSummary, cells: ListCell[], count180: number }[]
  droppedParams: DroppedParam[]
  suggestedQuery: string | null
}

// GET /cards/count
export interface CardCountData {
  total: number
}

// GET /cards/{id}
export interface CardDetailData {
  card: CardSummary
  otherRarities: { id: string, rarity: Rarity }[]
  hasSales: boolean
}

// GET /cards/{id}/stats
export interface CardStatsData {
  period: StatsPeriod
  grades: { stats: GradeStats, lastSale: LatestSale }[]
}

// GET /cards/{id}/sales
export type Outlier = 'high' | 'low' | null

export interface CardSalesData {
  total: number
  items: { sale: Sale, outlier: Outlier }[]
  nextCursor: string | null
}

// GET /cards/{id}/chart
export interface ChartSeries {
  grade: GradeToken
  points: { saleId: string, soldOn: TokyoDate, soldOnApprox: boolean, priceJpy: number, platform: { id: string, name: string }, outlier: Outlier }[]
  line: { on: TokyoDate, medianJpy: number }[]
}

export interface ChartData {
  from: TokyoDate | null
  to: TokyoDate
  lineUnit: 'month' | 'quarter' | null
  series: ChartSeries[]
}

// GET /search/suggestions
export interface SearchMatch {
  field: 'cardNumber' | 'name' | 'alias'
  locale: 'zh-TW' | 'ja' | 'en' | null
  text: string
  kind: string
  /** [start, end) pairs usable with String.slice. */
  ranges: [number, number][]
}

export interface SuggestionData {
  total: number
  items: { card: CardSummary, matches: SearchMatch[] }[]
}

// GET /rates
export interface Rate {
  rate: number
  date: TokyoDate
  ageDays: number
  isDemo: boolean
}

export interface RatesData {
  base: 'JPY'
  rates: { TWD: Rate | null, USD: Rate | null }
  attribution: { text: string, url: string }
}

// Admin
export interface AdminMe {
  githubId: string
  login: string
  csrfToken: string
}

export interface AdminPlatformsData {
  items: { id: string, name: string, isActive: boolean }[]
}

export interface AdminSaleInput {
  cardId: string
  grade: GradeToken
  soldOn: TokyoDate
  priceJpy: number
  platformId: string
  listingId: string
  url: string
  title: string | null
  isDemo: boolean
}

/** A recorded sale with what only the owner sees. */
export interface AdminSale extends Sale {
  card: CardSummary
  listingId: string
  title: string | null
  importId: string | null
  linkCheckedAt: string | null
  createdAt: string
  /** Sent back with a change, so that a change made in between is not overwritten. */
  version: string
}

/** The whole sale: every field replaces the one on file. */
export interface AdminSaleEdit extends Omit<AdminSaleInput, 'isDemo'> {
  soldOnApprox: boolean
  linkStatus: Sale['linkStatus']
  version: string
}

export interface AdminSaleListData {
  total: number
  page: number
  pageSize: number
  pageCount: number
  items: AdminSale[]
}

export interface FieldError {
  field: string
  code: string
  value: unknown
}

export interface ImportRowError {
  line: number
  endLine: number
  code: string
  column: string | null
  value: string | null
}

export interface ImportRecord {
  id: string | null
  source: string
  /** Null when the rows were pasted. */
  fileName: string | null
  isDemo: boolean
  dryRun: boolean
  status: string
  totalRows: number
  acceptedRows: number
  reviewRows: number
  rejectedRows: number
  errorRows: number
  /** Absent in the list endpoint. */
  rowErrors?: ImportRowError[]
  ignoredColumns: string[]
  createdAt: string
}

export interface Paged<T> {
  items: T[]
  nextCursor: string | null
}

export interface ReviewItem {
  id: string
  importId: string | null
  isDemo: boolean
  status: 'pending' | 'approved' | 'dismissed'
  verdict: 'needs_review' | 'rejected'
  reasons: ReasonCode[]
  title: string | null
  platformId: string
  listingId: string
  url: string
  priceJpy: number
  soldOn: TokyoDate
  /** `soldOn` is a guess of the owner's or of the page's: shown with 約. */
  soldOnApprox: boolean
  parsed: {
    gradingCompany: GradingCompany | null
    grade: Grade | null
    cardNumber: string | null
    rarity: Rarity | null
    cardPrintId: string | null
  }
  candidates: CardSummary[]
  saleId: string | null
  note: string | null
  createdAt: string
  resolvedAt: string | null
}

export interface ReviewListData extends Paged<ReviewItem> {
  total: number
}

export interface AdminCard extends CardSummary {
  setCode: string
  aliases: string[]
  /** What the owner chose. Null: the first character of the zh-TW name. */
  plateGlyphOverride: string | null
  otherRarities: OtherRarities
  /** Demo and real sales together. */
  saleCount: number
  /** Changes whenever anything that can be edited does. Sent back with PUT. */
  version: string
}

export interface AdminCardListData {
  total: number
  page: number
  pageSize: number
  pageCount: number
  items: AdminCard[]
}

/** Body of POST and PUT /admin/cards, without `confirm` and `version`. */
export interface AdminCardInput {
  cardNumber: string
  series: number
  rarity: Rarity
  names: LocalizedNames
  aliases: string[]
  plateGlyphOverride: string | null
  otherRarities: OtherRarities
}

/** `details` of CONFIRMATION_REQUIRED. */
export type CardConfirmation =
  | { code: 'CHANGES_TWIN_SERIES', cardNumber: string, rarity: Rarity, fromSeries: number, toSeries: number }
  | { code: 'MOVES_SALES', saleCount: number }

export interface CardImportChange {
  line: number
  cardId: string
  cardNumber: string
  rarity: Rarity
  field: string
  from: string | null
  to: string | null
}

export interface CardImportRecord {
  fileName: string | null
  dryRun: boolean
  /** What the check would write. Sent back with the import, which refuses if it no longer holds. */
  planHash: string
  totalRows: number
  createdRows: number
  updatedRows: number
  unchangedRows: number
  errorRows: number
  changes: CardImportChange[]
  /** Sets in the file that end up with cards of several series. */
  mixedSets: { setCode: string, series: number[] }[]
  rowErrors: ImportRowError[]
  ignoredColumns: string[]
}

/** One item of POST /admin/pastes/preview, in the order of the rows sent. */
export interface PastePreviewItem {
  state: 'new' | 'recorded' | 'pending' | 'dismissed'
  /** The sale when recorded, else the review item. */
  existingId: string | null
  verdict: 'accepted' | 'needs_review' | 'rejected'
  reasons: ReasonCode[]
  grade: GradeToken | null
  cardId: string | null
  candidates: CardSummary[]
  matchedBy: 'number' | 'name' | null
  /** The suggestion cannot be relied on: it has to be picked one by one. */
  doubtful: boolean
}

export interface PasteRowInput {
  platformId: string
  listingId: string
  title: string
  priceJpy: number
  soldOn: TokyoDate
  soldOnApprox: boolean
}
export interface PasteSaleInput extends PasteRowInput {
  cardId: string
  grade: GradeToken
}
/** Body of POST /admin/pastes. */
export interface PasteRecordInput {
  isDemo: false
  sales: PasteSaleInput[]
  reviews: PasteRowInput[]
  dismissed: PasteRowInput[]
}
