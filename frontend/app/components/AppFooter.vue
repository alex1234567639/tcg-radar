<script setup lang="ts">
const site = useSiteState()
const { t } = useI18n()
const FALLBACK = { text: 'Rates By Exchange Rate API', url: 'https://www.exchangerate-api.com' }
const attribution = computed(() => site.value.attribution ?? FALLBACK)

const rate = computed(() => {
  const twd = site.value.rates?.TWD ?? null
  const usd = site.value.rates?.USD ?? null
  const any = twd ?? usd
  if (!any) return null
  const date = formatDate(any.date, site.value.today)
  // Both currencies come from one payload, so one date describes them.
  if (any.isDemo) {
    const text = twd && usd
      ? t('footer.demoRateNote', { twdRate: twd.rate, usdRate: usd.rate })
      : t('footer.demoRateNoteOne', { symbol: twd ? 'NT$' : 'US$', rate: any.rate })
    return { text, stale: null }
  }
  const text = twd && usd
    ? t('footer.rateNote', { twdRate: twd.rate, usdRate: usd.rate, date })
    : t('footer.rateNoteOne', { symbol: twd ? 'NT$' : 'US$', rate: any.rate, date })
  // Daily updates: yesterday's rate is normal, anything older means an update failed.
  return { text, stale: any.ageDays > 1 ? t('footer.rateStale', { date }) : null }
})
</script>

<template>
  <footer class="foot">
    <div class="wrap">
      <p><Clauses :text="$t('footer.priceNote')" />{{ $i18n.locale === 'en' ? ' ' : '' }}<Clauses v-if="rate" :text="rate.text" /></p>
      <p v-if="rate?.stale"><Clauses :text="rate.stale" /></p>
      <p><Clauses :text="$t('footer.disclaimer')" /></p>
      <p><a class="lnk" :href="attribution.url" rel="noopener">{{ attribution.text }}</a></p>
    </div>
  </footer>
</template>
