<script setup lang="ts">
// The API's `message` is for debugging only, so the copy here depends on nothing but what failed.
defineProps<{ title?: string, note?: string }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="state" role="alert">
    <p class="msg">{{ title ?? $t('states.dataErrorTitle') }}</p>
    <p>{{ note ?? $t('states.errorApi') }}</p>
    <button type="button" class="btn pri" @click="$emit('retry')">{{ $t('states.retry') }}</button>
  </div>
</template>
