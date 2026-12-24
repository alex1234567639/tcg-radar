<script setup lang="ts">
import type { SearchMatch, SuggestionData } from '~/types/api'

const props = defineProps<{ item: SuggestionData['items'][number] }>()
const { locale } = useI18n()

const name = computed(() => pickName(props.item.card.names, locale.value))
const find = (test: (m: SearchMatch) => boolean) => props.item.matches.find(test)
const nameMatch = computed(() => find((m) => m.field === 'name' && m.text === name.value.text))
const numberMatch = computed(() => find((m) => m.field === 'cardNumber'))
// A nickname has its own line when it is what matched best.
const alias = computed(() => (props.item.matches[0]?.field === 'alias' ? props.item.matches[0] : undefined))
// Matched only in a name of another language: show that name, or the row would look unrelated.
const other = computed(() => (alias.value || nameMatch.value || numberMatch.value ? undefined : find((m) => m.field === 'name')))
const lang = (code: string | null) => (code === 'zh-TW' ? 'zh-Hant' : code ?? undefined)
// The same split as CardName: a full-width subtitle wraps as one piece.
const parts = computed(() => {
  const { text } = name.value
  const at = text.indexOf('－')
  const ranges = nameMatch.value?.ranges ?? []
  if (at <= 0) return [{ text, ranges }]
  return [
    { text: text.slice(0, at), ranges },
    { text: text.slice(at), ranges: ranges.map(([a, b]): [number, number] => [Math.max(a - at, 0), b - at]) },
  ]
})
</script>

<template>
  <CardThumb :card="item.card" :size="44" />
  <span>
    <span class="nm" :lang="name.lang">
      <span v-for="(part, i) in parts" :key="i" :class="{ whole: i > 0 }"><SearchMark :text="part.text" :ranges="part.ranges" /></span>
    </span>
    <span class="meta">
      <i18n-t v-if="alias" keypath="search.alias" tag="span" class="full" scope="global">
        <template #alias><SearchMark :text="alias.text" :ranges="alias.ranges" /></template>
      </i18n-t>
      <span v-if="other" class="full" :lang="lang(other.locale)"><SearchMark :text="other.text" :ranges="other.ranges" /></span>
      <span class="nw"><SearchMark :text="item.card.cardNumber" :ranges="numberMatch?.ranges" /></span>
      <span class="nw">{{ $t('list.seriesLong', { series: item.card.series }) }}</span>
      <RarityMark :rarity="item.card.rarity" />
    </span>
  </span>
</template>
