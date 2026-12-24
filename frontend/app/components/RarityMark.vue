<script setup lang="ts">
import type { Rarity } from '~/types/api'

defineProps<{ rarity: Rarity }>()
</script>

<template>
  <span class="rar" :class="rarity"><i />{{ $t(`common.rarity.${rarity}`) }}</span>
</template>
