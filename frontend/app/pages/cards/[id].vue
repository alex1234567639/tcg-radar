<script setup lang="ts">
import type { CardDetailData, CardStatsData, GradeToken, StatsPeriod } from '~/types/api'

const saleDate = useSaleDate()
const route = useRoute()
const router = useRouter()
const { t, locale } = useI18n()
const listLink = useListLink()
const id = encodeURIComponent(String(route.params.id))

// The URL is the only state: grade, compare and period.
const query = computed(() => parseDetailQuery(route.query))

const card = useApi<CardDetailData>(`/cards/${id}`)
const stats = useApi<CardStatsData>(() => `/cards/${id}/stats?period=${query.value.period}`)
const event = import.meta.server ? useRequestEvent() : undefined
await Promise.all([card, stats])

if (card.error.value?.code === 'CARD_NOT_FOUND') {
  throw createError({ statusCode: 404, statusMessage: 'Card not found', fatal: true })
}
// A backend we cannot reach must not look like a successful, empty page.
if (event && (card.error.value || stats.error.value)) setResponseStatus(event, 503)

const detail = card.data
const entries = computed(() => stats.data.value?.grades ?? [])
// The period of the numbers on screen; while the next one loads it lags behind the URL.
const period = computed<StatsPeriod>(() => stats.data.value?.period ?? query.value.period)
const selected = computed(() => selectGrade(entries.value, query.value.grade))
const current = computed(() => entries.value.find((e) => e.stats.grade === selected.value) ?? null)
const options = computed(() => (selected.value ? compareOptions(entries.value, selected.value) : []))
const compare = computed(() => {
  const asked = query.value.compare
  return asked && options.value.includes(asked) ? asked : null
})

const chartPath = computed(() => {
  const params = new URLSearchParams({ grade: selected.value ?? '', period: String(period.value) })
  if (compare.value) params.set('compare', compare.value)
  return `/cards/${id}/chart?${params}`
})
const salesPath = computed(() => `/cards/${id}/sales?grade=${selected.value}&period=${period.value}`)

function go(next: { grade?: GradeToken | null, compare?: GradeToken | null, period?: StatsPeriod }) {
  const state = { ...query.value, ...next }
  return router.replace({
    query: {
      ...(state.grade ? { grade: state.grade } : {}),
      ...(state.compare ? { compare: state.compare } : {}),
      ...(state.period === DEFAULT_PERIOD ? {} : { period: String(state.period) }),
    },
  })
}
const selectCell = (grade: GradeToken) => {
  // Choosing another grade ends the comparison.
  if (grade !== selected.value) go({ grade, compare: null })
}
// Adding a comparison pins the grade, so that it cannot move underneath it.
const setCompare = (grade: GradeToken | null) => go({ grade: selected.value, compare: grade })

// The button leaves with the empty state, so the section's heading takes the focus.
const chartHeading = useTemplateRef<HTMLElement>('chartHeading')
function showAll(grade: GradeToken) {
  moveFocus(chartHeading.value)
  go({ period: 'all', grade })
}

// Numbers that do not (yet) match the pressed period are dimmed.
const stale = computed(() => stats.pending.value || !!stats.error.value)

// Drops a comparison from the URL once it no longer applies (for example after a period change).
onMounted(() => {
  watch(
    () => [query.value.compare, compare.value, stats.pending.value] as const,
    ([asked, used, loading]) => {
      if (asked && !used && !loading && stats.data.value?.period === query.value.period) go({ compare: null })
    },
    { immediate: true },
  )
})

const range = computed(() => (period.value === 'all' ? t('detail.periodAll') : t('detail.periodRecent', { days: period.value })))
const ladderNote = computed(() => [
  t('detail.gradeNote'),
  ...(period.value === 'all' ? [] : [t('detail.changeNote', { days: period.value })]),
  t('detail.companyNote'),
  t('detail.tapHint'),
])
const periodLabel = (p: StatsPeriod) => (p === 'all' ? t('common.periods.all') : t('common.periods.days', { days: p }))
const retry = () => Promise.all([card.refresh(), stats.refresh()])

useSeoMeta({
  title: () => (detail.value ? `${pickName(detail.value.card.names, locale.value).text} ${detail.value.card.cardNumber}` : t('states.dataErrorTitle')),
  description: () => {
    if (!detail.value) return t('meta.description')
    const { names, cardNumber, rarity } = detail.value.card
    const text = t('meta.cardDescription', {
      name: pickName(names, locale.value).text,
      number: cardNumber,
      rarity: t(`common.rarity.${rarity}`),
    })
    // Demo prices must not pass as real ones in a search result either.
    return card.meta.value?.isDemo ? `${t('common.sampleData')} · ${text}` : text
  },
})
</script>

<template>
  <div class="wrap dtl">
    <NuxtLink class="crumb" :to="listLink()"><AppIcon name="left" />{{ $t('detail.backToList') }}</NuxtLink>

    <ErrorState v-if="!detail && card.error.value" @retry="retry" />
    <LoadingRows v-else-if="!detail" />
    <template v-else>
      <DetailIdentity :detail="detail" />

      <div v-if="!detail.hasSales" class="sec">
        <EmptyState :title="$t('states.noSalesCard')" :note="$t('states.noSalesCardNote')">
          <NuxtLink class="btn full" :to="listLink()">{{ $t('detail.backToList') }}</NuxtLink>
        </EmptyState>
      </div>

      <template v-else>
        <section class="sec">
          <div class="sech">
            <div class="hd bare">
              <h2>{{ $t('detail.gradePrices') }}</h2>
              <DemoTag :show="stats.meta.value?.isDemo" />
            </div>
            <div class="per" role="group" :aria-label="$t('detail.periodGroup')">
              <button v-for="p in PERIODS" :key="p" type="button" :aria-pressed="p === query.period" @click="go({ period: p })">
                {{ periodLabel(p) }}
              </button>
            </div>
          </div>
          <ErrorState v-if="stats.error.value" :title="$t('states.errorTitle')" @retry="stats.refresh" />
          <LoadingRows v-if="!stats.data.value && !stats.error.value" />
          <template v-if="stats.data.value">
            <div :class="{ dim: stale }">
              <DetailGradeLadder :entries="entries" :selected="selected" :period="period" @select="selectCell" />
            </div>
            <p class="note">
              <template v-for="(sentence, i) in ladderNote" :key="i">
                <Clauses :text="sentence" />{{ locale === 'en' ? ' ' : '' }}
              </template>
            </p>
          </template>
        </section>

        <template v-if="current">
          <section class="sec">
            <div class="hd">
              <h2 ref="chartHeading">{{ $t('detail.chartTitle', { grade: formatGradeLabel(current.stats.grade) }) }}</h2>
              <DemoTag :show="stats.meta.value?.isDemo" />
              <span class="sub">{{ range }}</span>
            </div>
            <div v-if="current.stats.count > 0" class="focus">
              <DetailSummary :stats="current.stats" :class="{ dim: stale }" />
              <DetailChart
                :path="chartPath"
                :grade="current.stats.grade"
                :compare="compare"
                :options="options"
                :period="period"
                :dim="stale"
                @compare="setCompare"
              />
            </div>
            <div v-else class="state" :class="{ dim: stale }">
              <p class="msg">{{ $t('states.noSalesPeriod', { days: period }) }}</p>
              <p>{{ $t('states.lastSoldInfo', { date: saleDate(current.lastSale), price: formatYen(current.lastSale.priceJpy) }) }}</p>
              <button type="button" class="btn" @click="showAll(current.stats.grade)">{{ $t('states.switchToAll') }}</button>
            </div>
          </section>

          <DetailSales
            v-if="current.stats.count > 0"
            v-slot="{ total }"
            :base="salesPath"
            :dim="stale"
          >
            <div class="hd">
              <h2>{{ $t('detail.recordsTitle', { grade: formatGradeLabel(current.stats.grade) }) }}</h2>
              <DemoTag :show="stats.meta.value?.isDemo" />
              <span v-if="total !== null" class="sub">{{ $t('detail.recordsCount', { count: total }, total) }}</span>
            </div>
          </DetailSales>
        </template>
      </template>
    </template>
  </div>
</template>
