<script setup lang="ts">
import type { GradeToken, StatsPeriod } from '~/types/api'

const saleDate = useSaleDate()
const props = defineProps<{ entries: GradeEntry[], selected: GradeToken | null, period: StatsPeriod }>()
const emit = defineEmits<{ select: [grade: GradeToken] }>()
const { approx } = useCurrency()
const site = useSiteState()

const rows = computed(() => ladderRows(props.entries))
</script>

<template>
  <div class="lad">
    <div class="h"><i class="mk-psa" />PSA</div>
    <div class="h g">{{ $t('list.grade') }}</div>
    <div class="h"><i class="mk-ars" />ARS</div>
    <template v-for="row in rows" :key="row.grade">
      <template v-for="(cell, i) in row.cells" :key="cell.company">
        <div v-if="i === 1" class="g">{{ row.grade }}</div>
        <div v-if="cell.state === 'invalid' || cell.state === 'never'" class="cell off">
          <span class="na">{{ cell.state === 'invalid' ? $t('detail.companyNotAvailable', { company: cell.company }) : $t('states.noSales') }}</span>
        </div>
        <button
          v-else
          type="button"
          class="cell"
          :class="{ idle: cell.state === 'idle' }"
          :aria-pressed="cell.token === selected"
          @click="emit('select', cell.token)"
        >
          <span class="vh">{{ $t('common.srGradeLabel', { grade: formatGradeLabel(cell.token) }) }}</span>
          <template v-if="cell.entry!.stats.latest">
            <span class="c-a">
              <span class="yen ln2"><span class="vh">{{ $t('detail.lastSold') }} </span>{{ formatYen(cell.entry!.stats.latest.priceJpy) }}</span>
              <span class="ln">
                <span class="nw">{{ saleDate(cell.entry!.stats.latest, site.today) }}</span>
                <span v-if="approx(cell.entry!.stats.latest.priceJpy)" class="nw">{{ approx(cell.entry!.stats.latest.priceJpy) }}</span>
              </span>
            </span>
            <span class="c-med ln"><span class="nw">{{ $t('detail.median') }} {{ formatYen(cell.entry!.stats.medianJpy!) }}</span></span>
            <span class="c-cnt ln"><span class="nw">{{ $t('list.countLabel', { count: cell.entry!.stats.count }, cell.entry!.stats.count) }}</span></span>
            <span class="c-chg">
              <span v-if="cell.entry!.stats.lowSample" class="tag warn">{{ $t('common.lowSample') }}</span>
              <Change v-else-if="cell.entry!.stats.change.available" :pct="(cell.entry!.stats.change as { pct: number }).pct" />
              <span v-else-if="'reason' in cell.entry!.stats.change && cell.entry!.stats.change.reason === 'previous_low_sample'" class="na">{{ $t('detail.prevNotEnough') }}</span>
            </span>
          </template>
          <template v-else>
            <span class="na c-a">{{ $t('states.noSalesPeriod', { days: period }) }}</span>
            <span class="na c-med">{{ $t('detail.lastTime', { date: saleDate(cell.entry!.lastSale), price: formatYen(cell.entry!.lastSale.priceJpy) }) }}</span>
          </template>
        </button>
      </template>
    </template>
  </div>
</template>
