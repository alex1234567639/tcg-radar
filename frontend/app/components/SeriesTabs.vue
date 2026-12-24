<script setup lang="ts">
import type { Series } from '#core/list-query.ts'

const SERIES: readonly Series[] = [2, 3, 4, 5, 6, 7]
const listLink = useListLink()
</script>

<template>
  <nav class="wrap" :aria-label="$t('home.seriesNav')">
    <div class="tabs">
      <NuxtLink v-for="series in SERIES" :key="series" :to="listLink({ series: [series] })" :aria-current="undefined">
        <span class="mob">{{ $t('list.seriesShort', { series }) }}</span>
        <span class="dsk-i nw">{{ $t('list.seriesLong', { series }) }}</span>
      </NuxtLink>
    </div>
  </nav>
</template>
