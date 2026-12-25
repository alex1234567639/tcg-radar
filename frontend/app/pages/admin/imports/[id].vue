<script setup lang="ts">
import type { ImportRecord } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
const route = useRoute()
const site = useSiteState()
const id = computed(() => String(route.params.id))
useHead({ title: () => `匯入 #${id.value}` })

const { data: record, error, pending, refresh } = useAdminGet<ImportRecord>(() => `/admin/imports/${encodeURIComponent(id.value)}`)
const waiting = computed(() => (record.value ? record.value.reviewRows + record.value.rejectedRows : 0))
</script>

<template>
  <div>
    <p><NuxtLink class="crumb" to="/admin/imports"><AppIcon name="left" small />CSV 匯入</NuxtLink></p>
    <template v-if="record">
      <h1 class="ad-brk">{{ record.fileName || `匯入 #${record.id}` }}</h1>
      <p class="ad-by"><AdminDatasetTag :is-demo="record.isDemo" /> <span class="sub">匯入 #{{ record.id }}　{{ formatTokyoTime(record.createdAt, site.today) }}（東京時間）</span></p>
      <AdminCounts :record="record" />
      <div v-if="waiting" class="ad-acts">
        <NuxtLink class="btn" :to="`/admin/reviews?importId=${record.id}`">看這次進待審的 {{ waiting }} 筆</NuxtLink>
      </div>
      <AdminImportIssues :record="record" :columns="CSV_COLUMNS" again="改好後重新上傳，已收錄的列會因為商品編號重複而被擋下，不會重複計入。" />
    </template>
    <template v-else>
      <h1>匯入 #{{ id }}</h1>
      <p v-if="error?.status === 404">沒有這次匯入的紀錄。</p>
      <LoadingRows v-else-if="pending" />
    </template>
    <AdminFailure v-if="error && error.status !== 404" what="匯入紀錄" :error="error" @retry="refresh()" />
  </div>
</template>
