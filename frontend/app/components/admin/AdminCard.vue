<script setup lang="ts">
import type { CardSummary } from '~/types/api'

// The rarity has a column of its own: it is the only thing that tells two cards with one number apart.
const props = defineProps<{ card: CardSummary }>()
const name = computed(() => pickName(props.card.names, 'zh-TW'))
// Listings are titled in Japanese, so the Japanese name helps to compare.
const japanese = computed(() => (props.card.names.ja && props.card.names.ja !== name.value.text ? props.card.names.ja : null))
</script>

<template>
  <span class="ad-card">
    <CardThumb :card="card" :size="44" />
    <span>
      <span class="nm" :lang="name.lang">{{ name.text }}</span>
      <span class="meta">
        <span class="nw">{{ card.cardNumber }}</span>
        <span class="nw">第 {{ card.series }} 期</span>
        <span v-if="japanese" lang="ja">{{ japanese }}</span>
      </span>
    </span>
    <span class="rar" :class="card.rarity"><i />{{ RARITY_TEXT[card.rarity] }}</span>
  </span>
</template>
