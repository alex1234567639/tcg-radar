import { convertJpy } from '#core/currency.ts'

export type Currency = 'jpy' | 'twd' | 'usd'
export const CURRENCY_SYMBOLS: Record<Currency, string> = { jpy: '¥', twd: 'NT$', usd: 'US$' }
const DEFAULTS: Record<string, Currency> = { 'zh-TW': 'twd', ja: 'jpy', en: 'usd' }

/** The preference lives in a cookie so the server renders the same currency as the browser. */
export function useCurrency() {
  const cookie = useCookie<string | null>('tcg_currency', { maxAge: 31_536_000, sameSite: 'lax', path: '/' })
  const stored = useState<string | null>('currency', () => cookie.value ?? null)
  const { locale, t } = useI18n()
  const site = useSiteState()

  const currency = computed<Currency>({
    get: () => stored.value === 'jpy' || stored.value === 'twd' || stored.value === 'usd'
      ? stored.value
      : DEFAULTS[locale.value] ?? 'twd',
    set: (value) => {
      stored.value = value
      cookie.value = value
    },
  })

  /** '約 NT$39,600', or null (yen only, or no rate). `target` overrides the preference. */
  function approx(jpy: number, target: Currency = currency.value): string | null {
    if (target === 'jpy' || jpy <= 0) return null
    const rate = site.value.rates?.[target === 'twd' ? 'TWD' : 'USD']?.rate
    if (!rate) return null
    return `${t('common.approx')} ${CURRENCY_SYMBOLS[target]}${formatNumber(convertJpy(jpy, rate))}`
  }

  return { currency, approx }
}
