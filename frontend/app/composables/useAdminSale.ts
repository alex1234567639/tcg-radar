// Pure helpers of the pages that change a recorded sale. No Nuxt imports, so node --test can load this file.
import type { AdminSale, AdminSaleEdit, CardSummary, FieldError } from '../types/api.ts'
import { formatGradeLabel, formatYen } from '../utils/format.ts'
import { checkSale, readPrice, type SaleForm } from './useAdminForm.ts'

export const LINK_TEXT = { unknown: '沒確認過', alive: '還看得到', dead: '已失效' } as const
export const LINK_STATUSES = ['unknown', 'alive', 'dead'] as const

/** The fields of the form, with the card that belongs to `cardId` for showing it. */
export interface SaleDraft extends SaleForm {
  card: CardSummary | null
  soldOnApprox: boolean
  linkStatus: AdminSale['linkStatus']
}

export const saleToDraft = (sale: AdminSale): SaleDraft => ({
  card: sale.card,
  cardId: sale.cardId,
  grade: sale.grade,
  soldOn: sale.soldOn,
  soldOnApprox: sale.soldOnApprox,
  price: String(sale.priceJpy),
  platformId: sale.platform.id,
  listingId: sale.listingId,
  url: sale.url,
  title: sale.title ?? '',
  linkStatus: sale.linkStatus,
  isDemo: sale.isDemo,
})

export const SALE_LABELS = {
  cardId: '卡片', grade: '分數', soldOn: '成交日', soldOnApprox: '約略日期', price: '價格', platformId: '平台',
  listingId: '商品編號', url: '網址', title: '原標題', linkStatus: '連結狀態',
} as const
export type SaleField = keyof typeof SALE_LABELS
const SALE_FIELDS = Object.keys(SALE_LABELS) as SaleField[]

/** As it would be saved, so that '¥1,000' is not a change of 1000. */
function savedValue(draft: SaleDraft, key: SaleField): string {
  if (key === 'price') return String(readPrice(draft.price) ?? draft.price)
  return String(draft[key] ?? '').trim()
}
const same = (a: SaleDraft, b: SaleDraft, key: SaleField): boolean => savedValue(a, key) === savedValue(b, key)

export const changedSaleFields = (draft: SaleDraft, sale: AdminSale): SaleField[] =>
  SALE_FIELDS.filter((key) => !same(draft, saleToDraft(sale), key))

/** Checks as for a new sale. `body` is null when something is wrong. */
export function checkSaleEdit(draft: SaleDraft, version: string, today: string | null): { errors: FieldError[], body: AdminSaleEdit | null } {
  const { errors, body } = checkSale(draft, today)
  if (!body) return { errors, body: null }
  const { isDemo: _, ...fields } = body
  return { errors, body: { ...fields, soldOnApprox: draft.soldOnApprox, linkStatus: draft.linkStatus, version } }
}

/**
 * The sale was changed elsewhere while `draft` was being made from `base`: fields left alone follow
 * `current`, edited ones stay. `conflicts` are those that both sides changed, to different values.
 */
export function mergeSale(draft: SaleDraft, base: AdminSale, current: AdminSale): { draft: SaleDraft, conflicts: SaleField[] } {
  const was = saleToDraft(base)
  const now = saleToDraft(current)
  const merged: SaleDraft = { ...now }
  const conflicts: SaleField[] = []
  for (const key of SALE_FIELDS) {
    if (same(draft, was, key)) continue
    Object.assign(merged, { [key]: draft[key] })
    if (key === 'cardId') merged.card = draft.card
    if (!same(now, was, key) && !same(now, draft, key)) conflicts.push(key)
  }
  return { draft: merged, conflicts }
}

/** What the sale says now, for a field that both sides changed. */
export function saleValueText(sale: AdminSale, key: SaleField): string {
  switch (key) {
    case 'cardId': return sale.card.cardNumber
    case 'grade': return formatGradeLabel(sale.grade)
    case 'price': return formatYen(sale.priceJpy)
    case 'platformId': return sale.platform.name
    case 'linkStatus': return LINK_TEXT[sale.linkStatus]
    case 'soldOnApprox': return sale.soldOnApprox ? '約略' : '確切'
    case 'title': return sale.title ?? '空白'
    default: return sale[key]
  }
}
