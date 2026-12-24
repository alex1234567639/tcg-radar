<script setup lang="ts">
import type { CardSummary, GradeToken } from '~/types/api'

defineProps<{ card: CardSummary, grade?: GradeToken, size: 44 | 56 }>()
const localePath = useLocalePath()
</script>

<template>
  <NuxtLink class="row" :to="localePath(`/cards/${card.id}`)">
    <CardThumb :card="card" :size="size" />
    <span>
      <span class="nm"><CardName :names="card.names" /></span>
      <span class="meta">
        <span class="nw no">{{ card.cardNumber }}</span>
        <RarityMark :rarity="card.rarity" />
        <span v-if="grade" class="gr">{{ formatGradeLabel(grade) }}</span>
      </span>
    </span>
    <slot />
  </NuxtLink>
</template>
