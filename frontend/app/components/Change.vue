<script setup lang="ts">
defineProps<{ pct: number }>()
</script>

<template>
  <span v-if="pct === 0" class="chg">{{ $t('common.a11y.flat') }} 0%</span>
  <span v-else class="chg" :class="pct > 0 ? 'up' : 'down'">
    <span class="vh">{{ $t(pct > 0 ? 'common.a11y.up' : 'common.a11y.down') }}</span>
    <svg viewBox="0 0 12 12" aria-hidden="true">
      <path v-if="pct > 0" d="M6 1 11.5 11H.5z" fill="currentColor" />
      <path v-else d="M6 10.5 1.3 1.7h9.4z" fill="none" stroke="currentColor" stroke-width="1.5" />
    </svg>{{ formatPct(pct) }}
  </span>
</template>
