// Pure display helpers. No Nuxt imports, so node --test can load this file.
import type { LocalizedNames } from '../types/api.ts'

export const formatNumber = (n: number): string => n.toLocaleString('en-US')

export const formatYen = (jpy: number): string => `¥${formatNumber(jpy)}`

/** 'MM/DD', with the year when it is not the year of the server's `today`. */
export function formatDate(date: string, today: string | null): string {
  const [y, m, d] = date.split('-')
  return today !== null && today.startsWith(`${y}-`) ? `${m}/${d}` : `${y}/${m}/${d}`
}

/** 'ARS-10plus' -> 'ARS 10+'. */
export const formatGradeLabel = (token: string): string => token.replace('-', ' ').replace('plus', '+')

/** U+2212 for minus, as in DESIGN.md. */
export function formatPct(pct: number): string {
  return pct === 0 ? '0%' : `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`
}

type NameLocale = keyof LocalizedNames
const FALLBACK: Record<NameLocale, readonly NameLocale[]> = {
  'zh-TW': ['zh-TW', 'ja', 'en'],
  ja: ['ja', 'zh-TW', 'en'],
  en: ['en', 'ja', 'zh-TW'],
}

/** The name to show and the language it is actually in. */
export function pickName(names: LocalizedNames, locale: string): { text: string, lang: string } {
  for (const key of FALLBACK[locale as NameLocale] ?? FALLBACK['zh-TW']) {
    const text = names[key]
    if (text) return { text, lang: key === 'zh-TW' ? 'zh-Hant' : key }
  }
  return { text: '', lang: locale }
}

/** Splits after sentence punctuation so each clause can be kept together when wrapping. */
export const splitClauses = (text: string): string[] =>
  text.split(/(?<=[，、。？！])|(?<=[,.?!] )/u).filter((part) => part !== '')
