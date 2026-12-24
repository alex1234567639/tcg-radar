// Pure rules of the card detail page. Relative imports so node --test can load this file.
import { compareGradesDesc, isValidGrade } from '../../../backend/src/core/grades.ts'
import type { GradingCompany, StatsPeriod } from '../../../backend/src/core/types.ts'
import type { CardStatsData, GradeToken } from '../types/api.ts'

export type GradeEntry = CardStatsData['grades'][number]

export const PERIODS: readonly StatsPeriod[] = [7, 30, 90, 180, 'all']
export const DEFAULT_PERIOD: StatsPeriod = 180
export const FIRST_SALES = { desktop: 8, mobile: 6 } as const
export const MORE_SALES = 20

export function splitGrade(token: GradeToken): { company: GradingCompany, grade: string } {
  const at = token.indexOf('-')
  return { company: token.slice(0, at) as GradingCompany, grade: token.slice(at + 1).replace('plus', '+') }
}

const toToken = (company: GradingCompany, grade: string): GradeToken => `${company}-${grade.replace('+', 'plus')}`

const single = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** What the URL asks for. Anything unreadable is dropped; whether a grade exists is checked later. */
export function parseDetailQuery(query: Record<string, unknown>): {
  grade: GradeToken | null
  compare: GradeToken | null
  period: StatsPeriod
} {
  const token = (value: unknown) => {
    const text = single(value)
    return text !== null && /^(PSA|ARS)-(\d+(\.5)?|10plus)$/.test(text) ? text : null
  }
  const period = PERIODS.find((p) => String(p) === single(query.period)) ?? DEFAULT_PERIOD
  return { grade: token(query.grade), compare: token(query.compare), period }
}

/** Most sales in the period, then the newest sale, then the higher grade, then PSA. */
export function pickDefaultGrade(entries: readonly GradeEntry[]): GradeToken | null {
  const latest = (e: GradeEntry) => (e.stats.latest ?? e.lastSale).soldOn
  const best = [...entries].sort((a, b) => {
    const x = splitGrade(a.stats.grade)
    const y = splitGrade(b.stats.grade)
    return b.stats.count - a.stats.count
      || latest(b).localeCompare(latest(a))
      || compareGradesDesc(x.grade, y.grade)
      || y.company.localeCompare(x.company)
  })[0]
  return best?.stats.grade ?? null
}

/** The grade asked for when it has a record, otherwise the default. */
export const selectGrade = (entries: readonly GradeEntry[], asked: GradeToken | null): GradeToken | null =>
  entries.some((e) => e.stats.grade === asked) ? asked : pickDefaultGrade(entries)

/** Grades of the other company with sales in the period: what can be compared. */
export function compareOptions(entries: readonly GradeEntry[], selected: GradeToken): GradeToken[] {
  const { company } = splitGrade(selected)
  return entries
    .filter((e) => e.stats.count > 0 && splitGrade(e.stats.grade).company !== company)
    .map((e) => e.stats.grade)
}

export interface LadderCell {
  /** invalid: the company has no such grade. never: no record. idle: none in the period. */
  state: 'invalid' | 'never' | 'idle' | 'traded'
  company: GradingCompany
  token: GradeToken
  /** Null for invalid and never. */
  entry: GradeEntry | null
}

/** One row per grade number either company has a record of, highest first; PSA left, ARS right. */
export function ladderRows(entries: readonly GradeEntry[]): { grade: string, cells: LadderCell[] }[] {
  const byToken = new Map(entries.map((e) => [e.stats.grade, e]))
  const grades = [...new Set(entries.map((e) => splitGrade(e.stats.grade).grade))].sort(compareGradesDesc)
  return grades.map((grade) => ({
    grade,
    cells: (['PSA', 'ARS'] as const).map((company): LadderCell => {
      const token = toToken(company, grade)
      const entry = byToken.get(token)
      const state = entry
        ? entry.stats.count > 0 ? 'traded' : 'idle'
        : isValidGrade(company, grade) ? 'never' : 'invalid'
      return { state, company, token, entry: entry ?? null }
    }),
  }))
}

export const fullDate = (date: string): string => date.replaceAll('-', '/')

/** Only web addresses may become links; anything else (javascript:, data:) is shown as dead. */
export const isWebUrl = (url: string): boolean => /^https?:\/\//i.test(url)

/** Japanese platform names keep their language. */
export const kanaLang = (text: string): 'ja' | undefined => (/[\u3040-\u30ff]/.test(text) ? 'ja' : undefined)
