// Pure helpers of the paste page. No Nuxt imports, so node --test can load this file.
import type { CardSummary, FieldError, GradeToken, PastePreviewItem, PasteRecordInput, PasteSaleInput } from '../types/api.ts'
import type { PastedListing, PastePlatform, PasteResult, PasteToken } from '../../../backend/src/core/paste-listings.ts'
import type { ReasonCode } from '../../../backend/src/core/types.ts'
import { findCardNumbers, formatCardNumber } from '../../../backend/src/core/card-number.ts'
import { normalizeText } from '../../../backend/src/core/normalize.ts'
import { readPrice } from './useAdminForm.ts'

/** What one request may hold. More than this has to be sent first. */
export const MAX_PASTE_ROWS = 500
export const EARLIEST_SALE = '1999-01-01'

export const PASTE_PLATFORM_TEXT: Record<PastePlatform, string> = { mercari: 'Mercari', yahoo_auction: 'Yahoo 拍賣', snkrdunk: 'SNKRDUNK' }

// ---------- clipboard to tokens ----------

/** The part of a DOM node that is read here, so that a test needs no DOM. */
export interface PasteNode {
  readonly nodeType: number
  readonly nodeName: string
  readonly nodeValue: string | null
  readonly childNodes: ArrayLike<PasteNode>
  getAttribute?(name: string): string | null
}

const SKIP = new Set(['SCRIPT', 'STYLE', 'SVG', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'EMBED', 'HEAD', 'TITLE', 'META', 'LINK', 'CANVAS', 'VIDEO', 'AUDIO', 'SELECT', 'TEXTAREA', 'MATH'])
const BLOCK = new Set(('ADDRESS ARTICLE ASIDE BLOCKQUOTE BR BUTTON DD DETAILS DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM '
  + 'H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN MENU NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL').split(' '))
// A copied page carries its computed styles, and most of its boxes are spans.
const BLOCK_STYLE = /(?:^|;)\s*display\s*:\s*(?:block|flex|grid|table|list-item|flow-root)/i

/** Only web addresses. Browsers ignore control characters and spaces in a scheme, so they are dropped first. */
function webHref(value: string | null): string | null {
  const href = (value ?? '').replace(/[\u0000-\u0020]/g, '')
  if (!href || (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:/i.test(href))) return null
  return href
}

/** Reads a parsed page without touching it. Walks with a stack: a page may be nested deeper than calls may go. */
export function pasteTokens(root: PasteNode): PasteToken[] {
  const tokens: PasteToken[] = []
  // Never merged: readPaste tells the gap between two listings from the gaps inside one by their number.
  const breakLine = () => void tokens.push({ type: 'break' })
  const stack: (PasteNode | (() => void))[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (typeof node === 'function') {
      node()
      continue
    }
    if (node.nodeType === 3) {
      const text = (node.nodeValue ?? '').replace(/\s+/g, ' ')
      if (text.trim()) tokens.push({ type: 'text', text })
      continue
    }
    // 1 is an element, 9 a document, 11 a fragment.
    if (![1, 9, 11].includes(node.nodeType)) continue
    const name = node.nodeName.toUpperCase()
    if (SKIP.has(name)) continue
    if (name === 'IMG') {
      const alt = node.getAttribute?.('alt')?.trim()
      if (alt) tokens.push({ type: 'image', alt })
      continue
    }
    if (BLOCK.has(name) || BLOCK_STYLE.test(node.getAttribute?.('style') ?? '')) {
      breakLine()
      stack.push(breakLine)
    }
    const href = name === 'A' ? webHref(node.getAttribute?.('href') ?? null) : null
    if (href) {
      tokens.push({ type: 'link', href })
      stack.push(() => tokens.push({ type: 'endlink' }))
    }
    for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!)
  }
  return tokens
}

/** What a clipboard without a web page in it holds. */
export function plainTextKind(text: string): 'empty' | 'address' | 'text' {
  const parts = text.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'empty'
  return parts.every((p) => /^(?:https?:\/\/|www\.)\S+$/i.test(p)) ? 'address' : 'text'
}

// ---------- rows ----------

export interface PasteRow {
  /** Stable, and usable in an element id. */
  id: number
  listing: PastedListing
  /** The pastes it was in. */
  pages: number[]
  /** Null until the server has answered. */
  check: PastePreviewItem | null
  /** Cards found by search, added to the candidates. */
  extra: CardSummary[]
  cardId: string | null
  grade: GradeToken | null
  soldOn: string
  soldOnApprox: boolean
  /** Set by "one day for all", so that it can be set again. */
  sharedDate: boolean
  /** Typed. Only used when the page gave no price. */
  price: string
  /** What the owner, or the first check, decided. Null: goes to the review queue. */
  choice: 'sale' | 'dismiss' | 'leave' | null
  /** The owner has decided something here: a later check must not undo it. */
  touched: boolean
  errors: FieldError[]
}

export interface PastePage {
  id: number
  platforms: { id: PastePlatform, count: number }[]
  found: number
  repeated: number
  unreadable: number
  /** The owner's word that everything on this page has been sold. Asked again for each paste. */
  soldConfirmed: boolean
}

export interface PasteDraft { nextId: number, pages: PastePage[], rows: PasteRow[], sharedDate: string }
export const emptyPasteDraft = (): PasteDraft => ({ nextId: 1, pages: [], rows: [], sharedDate: '' })

const listingKey = ({ platformId, listingId }: PastedListing) => `${platformId}/${listingId}`

/** Adds one paste to what is there. Null: it would be more than one request can take. */
export function addPaste(draft: PasteDraft, { listings, unreadable }: PasteResult): PastePage | null {
  // What is left of finished pages would only be in the way.
  if (!draft.rows.some(isOpen)) Object.assign(draft, { pages: [], rows: [] })
  const known = new Map(draft.rows.map((r) => [listingKey(r.listing), r]))
  const unique = [...new Map(listings.map((l) => [listingKey(l), l])).values()]
  const fresh = unique.filter((l) => !known.has(listingKey(l)))
  if (draft.rows.length + fresh.length > MAX_PASTE_ROWS) return null

  const page: PastePage = { id: draft.nextId++, platforms: [], found: unique.length, repeated: unique.length - fresh.length, unreadable, soldConfirmed: false }
  for (const listing of unique) {
    const seen = page.platforms.find((p) => p.id === listing.platformId)
    if (seen) seen.count++
    else page.platforms.push({ id: listing.platformId, count: 1 })
    const row = known.get(listingKey(listing))
    if (!row) continue
    // The same listing seen again can only add to what is known about it.
    row.pages.push(page.id)
    row.listing = { ...row.listing, priceJpy: row.listing.priceJpy ?? listing.priceJpy, soldStated: row.listing.soldStated || listing.soldStated }
    if (!row.soldOn && listing.soldOn) Object.assign(row, { soldOn: listing.soldOn, soldOnApprox: listing.soldOnApprox })
  }
  draft.pages.push(page)
  draft.rows.push(...fresh.map((listing): PasteRow => ({
    id: draft.nextId++, listing, pages: [page.id], check: null, extra: [], cardId: null, grade: null,
    soldOn: listing.soldOn ?? '', soldOnApprox: listing.soldOnApprox, sharedDate: false, price: '', choice: null, touched: false, errors: [],
  })))
  return page
}

/** Takes one paste back. What was also in another one stays. */
export function dropPage(draft: PasteDraft, id: number): void {
  draft.pages = draft.pages.filter((p) => p.id !== id)
  for (const row of draft.rows) row.pages = row.pages.filter((p) => p !== id)
  draft.rows = draft.rows.filter((r) => r.pages.length > 0)
}

/** Takes rows out, and the pages that have none left. */
export function dropRows(draft: PasteDraft, ids: ReadonlySet<number>): void {
  draft.rows = draft.rows.filter((r) => !ids.has(r.id))
  draft.pages = draft.pages.filter((p) => draft.rows.some((r) => r.pages.includes(p.id)))
}

/** The title contradicts the only card there is: agreeing to the whole group must not agree to this. */
const DOUBTFUL: readonly ReasonCode[] = ['RARITY_MISMATCH', 'OTHER_RARITY_STATED', 'RARITY_CONFLICT']
export const isDoubtful = (row: PasteRow): boolean => row.check?.reasons.some((r) => DOUBTFUL.includes(r)) ?? false

/** Takes in what the server found. What the owner has decided stays. */
export function applyCheck(row: PasteRow, check: PastePreviewItem): void {
  row.check = check
  if (row.touched) return
  const accepted = check.verdict === 'accepted'
  row.cardId = accepted ? check.cardId : check.candidates.length === 1 ? check.candidates[0]!.id : null
  row.grade = check.grade
  row.choice = accepted && row.cardId && row.grade ? 'sale' : check.verdict === 'rejected' ? 'dismiss' : null
}

export const cardsOf = (row: PasteRow): CardSummary[] => {
  const candidates = row.check?.candidates ?? []
  return [...candidates, ...row.extra.filter((c) => !candidates.some((k) => k.id === c.id))]
}
export const cardOf = (row: PasteRow): CardSummary | null => cardsOf(row).find((c) => c.id === row.cardId) ?? null
export const priceOf = (row: PasteRow): number | null => row.listing.priceJpy ?? readPrice(row.price)

/** Not yet anywhere on the site, and so still to be dealt with. Unchecked rows count. */
export const isOpen = (row: PasteRow): boolean => row.check === null || row.check.state === 'new'

export type PasteGroup = 'ready' | 'confirm' | 'choose' | 'skip' | 'known' | 'waiting'
/** Follows the check alone, so that a row does not move away while it is being worked on. */
export function groupOf({ check }: PasteRow): PasteGroup {
  if (!check) return 'waiting'
  if (check.state !== 'new') return 'known'
  if (check.verdict === 'accepted') return 'ready'
  if (check.verdict === 'rejected') return 'skip'
  return check.candidates.length > 0 && check.grade ? 'confirm' : 'choose'
}

export function dateError(soldOn: string, today: string | null): FieldError | null {
  if (!soldOn) return { field: 'soldOn', code: 'MISSING_VALUE', value: null }
  if (soldOn < EARLIEST_SALE) return { field: 'soldOn', code: 'INVALID_DATE', value: soldOn }
  return today && soldOn > today ? { field: 'soldOn', code: 'FUTURE_DATE', value: soldOn } : null
}

/** What keeps a row from being sent, wherever it goes: the site stores no row without a date and a price. */
export function rowErrors(row: PasteRow, today: string | null): FieldError[] {
  if (!isOpen(row) || row.choice === 'leave') return []
  const errors = row.errors.slice()
  const add = (e: FieldError | null) => {
    if (e && !errors.some((x) => x.field === e.field)) errors.push(e)
  }
  add(dateError(row.soldOn, today))
  if (priceOf(row) === null) add({ field: 'priceJpy', code: row.price.trim() ? 'INVALID_PRICE' : 'MISSING_VALUE', value: row.price || null })
  return errors
}

/** Nothing says that it was sold: an asking price must not become a sale, now or from the queue later. */
export function needsSoldWord(row: PasteRow, pages: readonly PastePage[]): boolean {
  return isOpen(row) && (row.choice === 'sale' || row.choice === null) && !row.listing.soldStated
    && !pages.some((p) => p.soldConfirmed && row.pages.includes(p.id))
}

// ---------- decisions ----------

export const canRecord = (row: PasteRow): boolean => Boolean(row.cardId && row.grade)

export function setChoice(row: PasteRow, choice: PasteRow['choice']): void {
  if (choice === 'sale' && !canRecord(row)) return
  row.choice = choice
  row.touched = true
}

/** Choosing the last thing that was missing is the confirmation: the row is ticked. */
export function setCard(row: PasteRow, card: CardSummary): void {
  if (!cardsOf(row).some((c) => c.id === card.id)) row.extra.push(card)
  row.cardId = card.id
  settle(row, 'cardId')
}
export function setGrade(row: PasteRow, grade: GradeToken | null): void {
  row.grade = grade
  settle(row, 'grade')
}
function settle(row: PasteRow, field: string) {
  row.touched = true
  row.errors = row.errors.filter((e) => e.field !== field)
  row.choice = canRecord(row) ? 'sale' : row.choice === 'sale' ? null : row.choice
}

export function setDate(row: PasteRow, soldOn: string, soldOnApprox: boolean): void {
  Object.assign(row, { soldOn, soldOnApprox: soldOn !== '' && soldOnApprox, sharedDate: false })
  row.errors = row.errors.filter((e) => e.field !== 'soldOn')
}

/** Rows whose page gave no date, unless the owner has given one of their own. */
export const undated = (rows: readonly PasteRow[]): PasteRow[] => rows.filter((r) => isOpen(r) && r.choice !== 'leave' && (!r.soldOn || r.sharedDate))

export function shareDate(rows: readonly PasteRow[], soldOn: string): number {
  const targets = undated(rows)
  for (const row of targets) {
    setDate(row, soldOn, true)
    row.sharedDate = true
  }
  return targets.length
}

/** Platforms of which not one pasted listing is on the site: a first paste, or one after a long break. */
export function newGround(rows: readonly PasteRow[]): PastePlatform[] {
  const checked = rows.filter((r) => r.check)
  return [...new Set(checked.map((r) => r.listing.platformId))]
    .filter((id) => !checked.some((r) => r.listing.platformId === id && !isOpen(r)))
}

export interface PasteTotals { sale: number, review: number, dismiss: number, leave: number }
export function pasteTotals(rows: readonly PasteRow[]): PasteTotals {
  const totals: PasteTotals = { sale: 0, review: 0, dismiss: 0, leave: 0 }
  for (const row of rows) if (isOpen(row)) totals[row.choice ?? 'review']++
  return totals
}

// ---------- requests ----------

const listOf = (row: PasteRow) => ({
  platformId: row.listing.platformId,
  listingId: row.listing.listingId,
  title: row.listing.title,
  soldOn: row.soldOn,
  soldOnApprox: row.soldOnApprox,
})

/** The check reads titles only but insists on a price, so a row without one is sent with a stand-in. Nothing is stored. */
export const previewBody = (rows: readonly PasteRow[], today: string | null) => ({
  rows: rows.map((row) => {
    const dated = !dateError(row.soldOn, today)
    return { ...listOf(row), priceJpy: priceOf(row), soldOn: dated ? row.soldOn : null, soldOnApprox: dated && row.soldOnApprox }
  }),
})

export type PasteList = 'sales' | 'reviews' | 'dismissed'
/** `sent` tells which row an error of the answer is about. Call only when no row has an error. */
export function recordBody(rows: readonly PasteRow[]): { body: PasteRecordInput, sent: Record<PasteList, PasteRow[]> } {
  const open = rows.filter(isOpen)
  const sent = {
    sales: open.filter((r) => r.choice === 'sale'),
    reviews: open.filter((r) => r.choice === null),
    dismissed: open.filter((r) => r.choice === 'dismiss'),
  }
  const plain = (row: PasteRow) => ({ ...listOf(row), priceJpy: priceOf(row)! })
  return {
    sent,
    body: {
      // A pasted page is a real marketplace page. There is nothing to choose.
      isDemo: false,
      sales: sent.sales.map((r): PasteSaleInput => ({ ...plain(r), cardId: r.cardId!, grade: r.grade! })),
      reviews: sent.reviews.map(plain),
      dismissed: sent.dismissed.map(plain),
    },
  }
}

/** The first readable card number of a title, for the link that adds a missing card. */
export function titleNumber(title: string): string | null {
  const n = findCardNumbers(normalizeText(title)).find((m) => m.region === '' || m.region === 'JP')
  return n ? formatCardNumber(n) : null
}
