<script setup lang="ts">
import type { FileProblem } from '~/composables/useAdminImport'

defineProps<{ problems: FileProblem[] }>()
</script>

<template>
  <ul class="ad-list">
    <li v-for="(p, i) in problems" :key="i"><AppIcon name="warn" small />{{ (FILE_ERROR_TEXT as Record<string, string>)[p.code] ?? p.code }}<code v-if="p.column">{{ p.column }}</code></li>
  </ul>
</template>
