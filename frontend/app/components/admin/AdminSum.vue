<script setup lang="ts">
// Rows of a file written as a sum, so that a row that went missing would show.
defineProps<{ parts: { op: string, label: string, n: number, note: string, bad?: boolean }[] }>()
</script>

<template>
  <dl class="ad-sum">
    <div v-for="part in parts" :key="part.label" :class="{ bad: part.bad }">
      <dt>{{ part.label }}</dt>
      <dd><span v-if="part.op" class="op" aria-hidden="true">{{ part.op }}</span>{{ formatNumber(part.n) }}</dd>
      <dd class="sub">{{ part.note }}</dd>
    </div>
  </dl>
</template>
