<script setup lang="ts">
import type { CardDetailData } from '~/types/api'

const route = useRoute()
const { t, locale } = useI18n()
const { data, error } = await useApi<CardDetailData>(() => `/cards/${encodeURIComponent(String(route.params.id))}`)

if (error.value?.code === 'CARD_NOT_FOUND') {
  throw createError({ statusCode: 404, statusMessage: 'Card not found', fatal: true })
}

useSeoMeta({
  title: () => (data.value ? `${pickName(data.value.card.names, locale.value).text} ${data.value.card.cardNumber}` : t('common.brand')),
  description: () => t('meta.description'),
})
</script>

<template>
  <div class="wrap dtl">
    <h1 v-if="data"><CardName :names="data.card.names" /></h1>
  </div>
</template>
