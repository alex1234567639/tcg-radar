<script setup lang="ts">
import type { CardListData, TokyoDate } from '~/types/api'

const saleDate = useSaleDate()
const props = defineProps<{ columns: string[], items: CardListData['items'], today: TokyoDate | null }>()
const { locale } = useI18n()
const localePath = useLocalePath()
const { approx } = useCurrency()

// More than five grade columns: scroll sideways, with the card column held in place.
const wide = computed(() => props.columns.length > 5)
// Four or five columns can already overflow the narrower layouts, so the keyboard must be able to scroll them.
const scrollable = computed(() => props.columns.length > 3)
const minWidth = computed(() => (wide.value ? `${260 + props.columns.length * 128 + 90}px` : '700px'))
// The Japanese name goes under the shown one unless it is the shown one.
const second = (names: CardListData['items'][number]['card']['names']) =>
  names.ja && pickName(names, locale.value).text !== names.ja ? names.ja : null
</script>

<template>
  <div
    class="tscroll" :tabindex="scrollable ? 0 : undefined"
    :role="scrollable ? 'region' : undefined" :aria-label="scrollable ? $t('list.tableLabel') : undefined"
  >
    <table class="t list" :class="{ wide }" :style="{ minWidth }">
      <thead>
        <tr>
          <th scope="col" class="card">{{ $t('list.cardColumn') }}</th>
          <th v-for="grade in columns" :key="grade" scope="col" class="r">{{ formatGradeLabel(grade) }}</th>
          <th scope="col" class="r count">{{ $t('list.countHeaderDays', { days: 180 }) }}<br>{{ $t('list.countHeader') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="item in items" :key="item.card.id">
          <th scope="row" class="card">
            <NuxtLink class="idc" :to="localePath(`/cards/${item.card.id}`)">
              <CardThumb :card="item.card" :size="64" />
              <span>
                <span class="nm"><CardName :names="item.card.names" /></span>
                <span v-if="second(item.card.names)" class="meta" lang="ja">{{ second(item.card.names) }}</span>
                <span class="meta">
                  <span class="nw">{{ item.card.cardNumber }}</span>
                  <span>{{ $t('list.seriesLong', { series: item.card.series }) }}</span>
                  <RarityMark :rarity="item.card.rarity" />
                </span>
              </span>
            </NuxtLink>
          </th>
          <td v-for="cell in item.cells" :key="cell.grade" class="r">
            <template v-if="cell.latest">
              <div class="yen">{{ formatYen(cell.latest.priceJpy) }}</div>
              <div v-if="approx(cell.latest.priceJpy)" class="sub nw">{{ approx(cell.latest.priceJpy) }}</div>
              <div class="sub">
                <span v-if="cell.lowSample && cell.count180 > 0" class="tag warn">{{ $t('common.lowSample') }}</span>
                {{ ' ' }}<span class="nw">{{ saleDate(cell.latest, today) }}</span>
              </div>
            </template>
            <span v-else class="none">{{ $t('list.noSales') }}</span>
          </td>
          <td class="r">{{ $t('list.countLabel', { count: item.count180 }, item.count180) }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
