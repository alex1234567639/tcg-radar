<script setup lang="ts">
const props = defineProps<{ text: string }>()
const parts = computed(() => splitClauses(props.text))
</script>

<template>
  <span v-for="(part, i) in parts" :key="i" class="cl">{{ part.trimEnd() }}{{ part.endsWith(' ') ? '\u00a0' : '' }}</span>
</template>
