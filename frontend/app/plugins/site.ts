import type { RatesData } from '~/types/api'

// The demo banner sits above the page, so its data must be known before the page renders.
export default defineNuxtPlugin({
  name: 'site',
  async setup() {
    const site = useSiteState()
    const request = useApiClient()
    const load = async () => {
      const result = await request<RatesData>('/rates')
      if (!result.ok) return
      site.value = {
        today: result.meta.today,
        isDemo: result.meta.isDemo,
        rates: result.data.rates,
        attribution: result.data.attribution,
      }
    }
    if (import.meta.server) await load()
    else if (!site.value.rates) onNuxtReady(load)
  },
})
