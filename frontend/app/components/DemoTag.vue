<script setup lang="ts">
// Defaults to the site's dataset; pass the response's own flag when you have it.
const props = withDefaults(defineProps<{ show?: boolean }>(), { show: undefined })
const site = useSiteState()
const visible = computed(() => props.show ?? site.value.isDemo)
</script>

<template>
  <span v-if="visible" class="dtag">{{ $t('common.sampleData') }}</span>
</template>
