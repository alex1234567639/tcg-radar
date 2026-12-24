<script setup lang="ts">
defineProps<{ jpy: number }>()
const { approx } = useCurrency()
</script>

<template>
  <span class="pr">
    <span class="yen">{{ formatYen(jpy) }}</span>
    <span v-if="approx(jpy)" class="sub nw ln2">{{ approx(jpy) }}</span>
    <slot />
  </span>
</template>
