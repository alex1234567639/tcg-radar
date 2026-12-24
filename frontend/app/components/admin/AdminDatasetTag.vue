<script setup lang="ts">
defineProps<{ isDemo: boolean }>()
</script>

<template>
  <span :class="isDemo ? 'dtag' : 'ad-real'">{{ isDemo ? '示範' : '真實' }}</span>
</template>
