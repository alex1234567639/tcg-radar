<script setup lang="ts">
import type { ApiFailure } from '~/types/api'

defineProps<{ what: string, error: ApiFailure }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="ad-box" role="alert">
    <AppIcon name="warn" />
    <p><b>{{ what }}讀取失敗。</b>{{ error.status === 401 ? '登入已過期，登入後會自動重新讀取。' : '已經顯示的內容可能不是最新的。' }}</p>
    <button type="button" class="btn" @click="$emit('retry')">重新讀取</button>
  </div>
</template>
