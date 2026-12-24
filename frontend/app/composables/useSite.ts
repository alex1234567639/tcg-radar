import type { RatesData } from '~/types/api'

export interface SiteState {
  /** Server's Tokyo date; dates get a year by comparing with this, never with the browser clock. */
  today: string | null
  isDemo: boolean
  rates: RatesData['rates'] | null
  attribution: RatesData['attribution'] | null
}

/** Filled by plugins/site.ts before anything renders. */
export const useSiteState = () =>
  useState<SiteState>('site', () => ({ today: null, isDemo: false, rates: null, attribution: null }))
