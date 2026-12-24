<script setup lang="ts">
import type { CardSummary, Sale } from '~/types/api'

defineProps<{ card: CardSummary, sale: Sale }>()
const site = useSiteState()
</script>

<template>
  <CardRow :card="card" :grade="sale.grade" :size="56">
    <Price :jpy="sale.priceJpy">
      <span class="sub nw ln2">{{ formatDate(sale.soldOn, site.today) }} {{ sale.platform.name }}</span>
    </Price>
  </CardRow>
</template>
