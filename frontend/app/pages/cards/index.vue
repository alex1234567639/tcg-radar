<script setup lang="ts">
const { t } = useI18n()
useSeoMeta({ title: () => t('list.title'), description: () => t('meta.description') })
</script>

<template>
  <div class="wrap dtl">
    <div class="lh" style="padding-top:20px"><h1>{{ $t('list.title') }}</h1></div>
  </div>
</template>
