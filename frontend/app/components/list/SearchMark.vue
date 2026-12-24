<script setup lang="ts">
// Text nodes only: names and nicknames are data, never markup.
const props = defineProps<{ text: string, ranges?: [number, number][] }>()
const parts = computed(() => splitByRanges(props.text, props.ranges ?? []))
</script>

<template>
  <template v-for="(part, i) in parts" :key="i"><mark v-if="part.mark">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template>
</template>
