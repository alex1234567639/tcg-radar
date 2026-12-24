<script setup lang="ts">
import type { LocalizedNames } from '~/types/api'

const props = defineProps<{ names: LocalizedNames }>()
const { locale } = useI18n()
const name = computed(() => pickName(props.names, locale.value))
// A full-width subtitle (－…－) wraps as one piece.
const parts = computed(() => {
  const at = name.value.text.indexOf('－')
  return at > 0 ? [name.value.text.slice(0, at), name.value.text.slice(at)] : [name.value.text, '']
})
</script>

<template>
  <span :lang="name.lang">{{ parts[0] }}<span v-if="parts[1]" style="display:inline-block">{{ parts[1] }}</span></span>
</template>
