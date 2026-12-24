<script setup lang="ts">
withDefaults(defineProps<{ rows?: number }>(), { rows: 3 })
</script>

<template>
  <div aria-busy="true">
    <span class="vh">{{ $t('states.loading') }}</span>
    <div v-for="i in rows" :key="i" class="row skrow" aria-hidden="true">
      <span class="sk" style="width:56px;height:70px" />
      <span><span class="sk" style="width:75%;height:16px" /><span class="sk" style="width:50%;height:12px;margin-top:9px" /></span>
      <span class="sk" style="width:76px;height:18px" />
    </div>
  </div>
</template>
