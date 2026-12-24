// Pure helpers of the card list and its search box. No Nuxt imports, so node --test can load this file.
import { formatGradeToken, GRADE_BUTTONS, LIST_PAGE_SIZE } from '../../../backend/src/core/list-query.ts'
import type { GradeButton, GradeRef, ListQuery } from '../../../backend/src/core/list-query.ts'

export type ListFilterState = Pick<ListQuery, 'series' | 'rarity' | 'company' | 'grades' | 'minJpy' | 'maxJpy'>

export const NO_FILTERS: ListFilterState = { series: [], rarity: [], company: null, grades: [], minJpy: null, maxJpy: null }

/** Query string of a route's fullPath. A '?' may also appear inside a value, so only the first one counts. */
export function searchOf(fullPath: string): string {
  const at = fullPath.indexOf('?')
  return at < 0 ? '' : fullPath.slice(at + 1)
}

export const toggleValue = <T>(list: readonly T[], value: T): T[] =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value]

const tokensOf = (button: GradeButton): string[] =>
  button.grades.map((grade) => formatGradeToken({ company: button.company, grade }))

/** 'mixed': a URL may select only some of an "and below" button. */
export function gradeButtonState(grades: readonly GradeRef[], button: GradeButton): boolean | 'mixed' {
  const chosen = new Set(grades.map(formatGradeToken))
  const count = tokensOf(button).filter((t) => chosen.has(t)).length
  return count === 0 ? false : count === button.grades.length ? true : 'mixed'
}

export function toggleGradeButton(grades: readonly GradeRef[], button: GradeButton): GradeRef[] {
  const tokens = new Set(tokensOf(button))
  const others = grades.filter((g) => !tokens.has(formatGradeToken(g)))
  if (gradeButtonState(grades, button) === true) return others
  return [...others, ...button.grades.map((grade) => ({ company: button.company, grade }))]
}

/** The highest grade of an "and below" button, which names it: PSA '7.5', ARS '7'. */
export const topGrade = (button: GradeButton): string =>
  button.grades.reduce((top, g) => (Number.parseFloat(g) > Number.parseFloat(top) ? g : top))

export type ListChip =
  | { key: string, kind: 'keyword', value: string, without: ListQuery }
  | { key: string, kind: 'series', value: number, without: ListQuery }
  | { key: string, kind: 'rarity', value: 'relief' | 'holographic', without: ListQuery }
  | { key: string, kind: 'company', value: 'PSA' | 'ARS', without: ListQuery }
  | { key: string, kind: 'grade', value: string, andBelow: boolean, without: ListQuery }
  | { key: string, kind: 'price', min: number | null, max: number | null, without: ListQuery }

/** One removable tag per applied filter, keyword first. `without` is the query after removing it. */
export function listChips(query: ListQuery): ListChip[] {
  const without = (patch: Partial<ListQuery>): ListQuery => ({ ...query, ...patch, page: 1 })
  const chips: ListChip[] = []
  if (query.q) chips.push({ key: 'q', kind: 'keyword', value: query.q, without: without({ q: '' }) })
  for (const value of query.series) {
    chips.push({ key: `series-${value}`, kind: 'series', value, without: without({ series: query.series.filter((s) => s !== value) }) })
  }
  for (const value of query.rarity) {
    chips.push({ key: `rarity-${value}`, kind: 'rarity', value, without: without({ rarity: query.rarity.filter((r) => r !== value) }) })
  }
  if (query.company) chips.push({ key: 'company', kind: 'company', value: query.company, without: without({ company: null }) })

  // A fully chosen "and below" button is one tag; everything else one tag per grade.
  const collapsed = GRADE_BUTTONS.filter((b) => b.andBelow && gradeButtonState(query.grades, b) === true)
  for (const grade of query.grades) {
    const button = collapsed.find((b) => b.company === grade.company && b.grades.includes(grade.grade))
    if (button) {
      if (grade.grade !== topGrade(button)) continue
      const token = formatGradeToken({ company: button.company, grade: topGrade(button) })
      chips.push({ key: `below-${token}`, kind: 'grade', value: token, andBelow: true, without: without({ grades: toggleGradeButton(query.grades, button) }) })
    } else {
      const token = formatGradeToken(grade)
      chips.push({ key: `grade-${token}`, kind: 'grade', value: token, andBelow: false, without: without({ grades: query.grades.filter((g) => formatGradeToken(g) !== token) }) })
    }
  }
  if (query.minJpy !== null || query.maxJpy !== null) {
    chips.push({ key: 'price', kind: 'price', min: query.minJpy, max: query.maxJpy, without: without({ minJpy: null, maxJpy: null }) })
  }
  return chips
}

const MAX_PRICE = 2_147_483_647

/** What a visitor typed into a price box: null for empty (or 0), undefined when it is not a price. */
export function parsePriceInput(text: string): number | null | undefined {
  const digits = text.normalize('NFKC').replace(/[¥円,\s]/g, '')
  if (digits === '') return null
  if (!/^\d+$/.test(digits)) return undefined
  const n = Number(digits)
  return n > MAX_PRICE ? undefined : n || null
}

/** Page numbers to show; null stands for a gap. */
export function pagerItems(page: number, pageCount: number): (number | null)[] {
  const all = Array.from({ length: pageCount }, (_, i) => i + 1)
  if (pageCount <= 7) return all
  const shown = all.filter((n) => n === 1 || n === pageCount || Math.abs(n - page) <= 1
    || (page <= 3 && n <= 4) || (page >= pageCount - 2 && n >= pageCount - 3))
  return shown.flatMap((n, i) => (i > 0 && n - shown[i - 1]! > 1 ? [null, n] : [n]))
}

/** The page to go to when the URL asks for one past the end, else null. */
export function pageBeyondEnd(data: { total: number, pageCount: number, page: number, }): number | null {
  return data.total > 0 && data.page > data.pageCount ? data.pageCount || Math.ceil(data.total / LIST_PAGE_SIZE) : null
}

/** Text cut at the matched [start, end) ranges, for rendering as text nodes. */
export function splitByRanges(text: string, ranges: readonly (readonly [number, number])[]): { text: string, mark: boolean }[] {
  const parts: { text: string, mark: boolean }[] = []
  let at = 0
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const from = Math.max(start, at)
    const to = Math.min(end, text.length)
    if (to <= from) continue
    if (from > at) parts.push({ text: text.slice(at, from), mark: false })
    parts.push({ text: text.slice(from, to), mark: true })
    at = to
  }
  if (at < text.length) parts.push({ text: text.slice(at), mark: false })
  return parts
}
