<script setup lang="ts">
// Under a field that was changed both here and elsewhere. What is in the field stays unless taken.
defineProps<{ value: string | null }>()
defineEmits<{ take: [] }>()
</script>

<template>
  <div v-if="value !== null" class="ad-theirs">
    <AppIcon name="warn" small />
    <p>別處也改了這一欄，目前是「<b>{{ value }}</b>」。上面是你改的。</p>
    <button type="button" class="btn" @click="$emit('take')">改用目前的</button>
  </div>
</template>
