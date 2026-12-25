<script setup lang="ts">
import type { CardListData, TokyoDate } from '~/types/api'

const saleDate = useSaleDate()
defineProps<{ items: CardListData['items'], today: TokyoDate | null }>()
const localePath = useLocalePath()
const { approx } = useCurrency()
</script>

<template>
  <ul class="mlist">
    <li v-for="item in items" :key="item.card.id">
      <NuxtLink class="mcard" :to="localePath(`/cards/${item.card.id}`)">
        <span class="hdr">
          <CardThumb :card="item.card" :size="64" />
          <span>
            <span class="nm"><CardName :names="item.card.names" /></span>
            <span class="meta">
              <span class="nw">{{ item.card.cardNumber }}</span>
              <span class="nw">{{ $t('list.seriesLong', { series: item.card.series }) }}</span>
              <RarityMark :rarity="item.card.rarity" />
            </span>
            <span class="meta">{{ $t('list.recentCount', { days: 180, count: item.count180 }, item.count180) }}</span>
          </span>
        </span>
        <span v-if="item.cells.length" class="cells">
          <span v-for="cell in item.cells" :key="cell.grade">
            <span class="k">{{ formatGradeLabel(cell.grade) }}</span>
            <template v-if="cell.latest">
              <span class="v">{{ formatYen(cell.latest.priceJpy) }}</span>
              <span v-if="approx(cell.latest.priceJpy)" class="d nw">{{ approx(cell.latest.priceJpy) }}</span>
              <span class="d">{{ saleDate(cell.latest, today) }}</span>
              <span v-if="cell.lowSample && cell.count180 > 0" class="tag warn">{{ $t('common.lowSample') }}</span>
            </template>
            <span v-else class="none">{{ $t('list.noSales') }}</span>
          </span>
        </span>
      </NuxtLink>
    </li>
  </ul>
</template>
