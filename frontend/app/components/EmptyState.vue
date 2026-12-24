<script setup lang="ts">
defineProps<{ title: string, note?: string }>()
</script>

<template>
  <div class="state">
    <p class="msg">{{ title }}</p>
    <p v-if="note">{{ note }}</p>
    <div v-if="$slots.default" class="acts"><slot /></div>
  </div>
</template>
