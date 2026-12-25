// Pure helpers of the back office. No Nuxt imports, so node --test can load this file.
import type { AdminSaleInput, FieldError, GradeToken } from '../types/api.ts'
import { isHttpUrl, parseImportPrice } from '../../../backend/src/core/import-csv.ts'
import { formatDate } from '../utils/format.ts'
import { CSV_COLUMNS } from './useAdminText.ts'

export const MAX_CSV_BYTES = 5 * 1024 * 1024

/** Accepts what a CSV accepts: '198,000', '¥198,000'. */
export const readPrice = (text: string): number | null => parseImportPrice(text)

export interface SaleForm {
  cardId: string | null
  grade: GradeToken | null
  soldOn: string
  price: string
  platformId: string
  listingId: string
  url: string
  title: string
  isDemo: boolean | null
}

/**
 * Checks what can be told without the server, with the server's own codes, so both kinds of error are
 * shown the same way. `body` is null when something is wrong.
 */
export function checkSale(form: SaleForm, today: string | null): { errors: FieldError[], body: AdminSaleInput | null } {
  const errors: FieldError[] = []
  const bad = (field: string, code: string, value: unknown = null) => errors.push({ field, code, value })
  const listingId = form.listingId.trim()
  const url = form.url.trim()
  const priceJpy = readPrice(form.price)

  if (!form.cardId) bad('cardId', 'MISSING_VALUE')
  if (!form.grade) bad('grade', 'MISSING_VALUE')
  if (!form.soldOn) bad('soldOn', 'MISSING_VALUE')
  else if (today && form.soldOn > today) bad('soldOn', 'FUTURE_DATE', form.soldOn)
  if (!form.price.trim()) bad('priceJpy', 'MISSING_VALUE')
  else if (priceJpy === null) bad('priceJpy', 'INVALID_PRICE', form.price)
  if (!form.platformId) bad('platformId', 'MISSING_VALUE')
  if (!listingId) bad('listingId', 'MISSING_VALUE')
  if (!url) bad('url', 'MISSING_VALUE')
  else if (!isHttpUrl(url)) bad('url', 'INVALID_URL', url)
  if (form.isDemo === null) bad('isDemo', 'MISSING_VALUE')

  if (errors.length > 0) return { errors, body: null }
  return {
    errors,
    body: {
      cardId: form.cardId!,
      grade: form.grade!,
      soldOn: form.soldOn,
      priceJpy: priceJpy!,
      platformId: form.platformId,
      listingId,
      url,
      title: form.title.trim() || null,
      isDemo: form.isDemo!,
    },
  }
}

/** Listing addresses come from outside: anything but plain http(s) is shown as text, never as a link. */
export const safeUrl = (url: string): string | null => (isHttpUrl(url) ? url : null)

/**
 * Where to go after signing in. Only a back-office address of this site passes, so a value planted in
 * storage cannot send the administrator elsewhere.
 */
export function safeReturn(path: string | null): string | null {
  if (!path?.startsWith('/')) return null
  const url = new URL(path, 'http://site.invalid')
  if (url.origin !== 'http://site.invalid' || !/^\/admin(\/|$)/.test(url.pathname) || /^\/admin\/login\/?$/.test(url.pathname)) return null
  return url.pathname + url.search
}

/** An approximate date must never read as an exact one. */
export const formatSoldOn = (soldOn: string, approx: boolean | undefined, today: string | null): string =>
  `${approx ? '約 ' : ''}${formatDate(soldOn, today)}`

/** '12/25 12:00' in Tokyo, where every date of this site is counted. */
export function formatTokyoTime(iso: string, today: string | null): string {
  const local = new Date(Date.parse(iso) + 9 * 3_600_000).toISOString()
  const [y, m, d] = local.slice(0, 10).split('-')
  return `${today?.startsWith(`${y}-`) ? '' : `${y}/`}${m}/${d} ${local.slice(11, 16)}`
}

const csvCell = (value: string): string => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value)

/** The BOM makes spreadsheets read the file as UTF-8; the importers skip it. */
export const csvText = (rows: readonly (readonly string[])[]): string =>
  `\uFEFF${rows.map((cells) => `${cells.map(csvCell).join(',')}\r\n`).join('')}`

/** Header plus one invented row. */
export function csvTemplate(platformId: string, today: string): string {
  const example: Record<string, string> = {
    soldOn: today,
    price: '12000',
    platform: platformId,
    listingId: 'EXAMPLE-0001',
    url: 'https://example.com/EXAMPLE-0001',
    cardNumber: 'DEMO2-JP001',
    rarity: 'relief',
    gradingCompany: 'PSA',
    grade: '10',
    title: '虛構示範，匯入前請刪掉這一列',
  }
  return csvText([CSV_COLUMNS.map((c) => c.names[0]!), CSV_COLUMNS.map((c) => example[c.column]!)])
}
