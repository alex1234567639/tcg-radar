<script setup lang="ts">
import type { CardSummary } from '~/types/api'

const props = defineProps<{
  card: CardSummary
  /** List sizes. Leave out on the detail page (`detail`), where CSS sizes it by viewport. */
  size?: 44 | 56 | 64
  detail?: boolean
}>()
const { t, locale } = useI18n()

const state = ref<'loading' | 'loaded' | 'failed'>('loading')
const img = useTemplateRef<HTMLImageElement>('img')
watch(() => props.card.image?.url, () => (state.value = 'loading'))
onMounted(() => {
  // The image may have finished before hydration attached the listeners.
  if (img.value?.complete) state.value = img.value.naturalWidth > 0 ? 'loaded' : 'failed'
})

const alt = computed(() =>
  props.detail ? t('common.cardImageAlt', { name: pickName(props.card.names, locale.value).text }) : '')
</script>

<template>
  <!-- A detail card that never had an image shows a square plate, without an empty tall box. -->
  <RarityPlate v-if="detail && !card.image" :glyph="card.plateGlyph" :rarity="card.rarity" />
  <span v-else class="slot" :class="size ? `s${size}` : undefined">
    <img
      v-if="card.image && state !== 'failed'"
      ref="img"
      class="cimg"
      :class="{ wait: state === 'loading' }"
      :src="card.image.url"
      :alt="alt"
      width="59"
      height="86"
      :loading="detail ? 'eager' : 'lazy'"
      decoding="async"
      :fetchpriority="detail ? 'high' : undefined"
      @load="state = 'loaded'"
      @error="state = 'failed'"
    >
    <RarityPlate v-else :glyph="card.plateGlyph" :rarity="card.rarity" :size="size" />
  </span>
</template>
