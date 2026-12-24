<script setup lang="ts">
const site = useSiteState()
</script>

<template>
  <div v-if="site.isDemo" class="demo">
    <div class="wrap"><b>{{ $t('common.sampleData') }}</b><span>{{ $t('common.sampleNotice') }}</span></div>
  </div>
</template>
