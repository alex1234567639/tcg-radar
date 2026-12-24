<script setup lang="ts">
import type { Rarity } from '~/types/api'

const props = defineProps<{ glyph: string | null, rarity: Rarity, size?: number }>()
</script>

<template>
  <span
    class="plate"
    :class="[props.rarity, { sm: size !== undefined && size <= 64 }]"
    :style="size === undefined ? undefined : { '--s': `${size}px` }"
    aria-hidden="true"
  ><b>{{ glyph }}</b></span>
</template>
