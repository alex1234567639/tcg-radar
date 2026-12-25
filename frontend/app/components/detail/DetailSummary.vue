<script setup lang="ts">
import type { GradeStats } from '~/types/api'

const saleDate = useSaleDate()
const props = defineProps<{ stats: GradeStats }>()
const { approx, currency } = useCurrency()
const yen = (v: number | null) => (v === null ? '—' : formatYen(v))
// The headline price lists both currencies, unless the visitor asked for yen only.
const converted = computed(() => {
  const jpy = props.stats.latest?.priceJpy
  if (jpy === undefined || currency.value === 'jpy') return []
  return [approx(jpy, 'twd'), approx(jpy, 'usd')].filter((v) => v !== null)
})
</script>

<template>
  <div v-if="stats.latest">
    <p class="sub">{{ $t('detail.lastSold') }} {{ saleDate(stats.latest) }}</p>
    <p class="big">{{ formatYen(stats.latest.priceJpy) }}</p>
    <p v-if="converted.length" class="fx"><span v-for="v in converted" :key="v" class="nw">{{ v }}</span></p>
    <template v-if="stats.lowSample">
      <p class="low"><span class="tag warn">{{ $t('common.lowSample') }}</span></p>
      <p class="note"><Clauses :text="$t('states.lowSampleNote', { count: stats.count }, stats.count)" /></p>
    </template>
    <dl class="st">
      <div><dt>{{ $t('detail.median') }}</dt><dd>{{ yen(stats.medianJpy) }}</dd></div>
      <div v-if="stats.period !== 'all'">
        <dt>{{ $t('detail.changeVs', { days: stats.period }) }}</dt>
        <dd>
          <Change v-if="stats.change.available" :pct="stats.change.pct" />
          <span v-else-if="stats.change.reason === 'low_sample'" class="tag warn">{{ $t('common.lowSample') }}</span>
          <span v-else class="sub">{{ $t('states.changeNotEnough') }}</span>
        </dd>
      </div>
      <div><dt>{{ $t('detail.average') }}</dt><dd>{{ yen(stats.meanJpy) }}</dd></div>
      <div>
        <dt>{{ $t('detail.averageExcl') }}</dt>
        <dd>{{ stats.meanExcludingOutliersJpy === null ? $t('detail.averageExclNotEnough') : formatYen(stats.meanExcludingOutliersJpy) }}</dd>
      </div>
      <div><dt>{{ $t('detail.min') }}</dt><dd>{{ yen(stats.minJpy) }}</dd></div>
      <div><dt>{{ $t('detail.max') }}</dt><dd>{{ yen(stats.maxJpy) }}</dd></div>
    </dl>
  </div>
</template>
