<script setup lang="ts">
import type { AdminPlatformsData } from '~/types/api'

const site = useSiteState()
const { data: platforms } = useAdminGet<AdminPlatformsData>('/admin/platforms')
const active = computed(() => (platforms.value?.items ?? []).filter((p) => p.isActive))
const NEED = { always: '必填', card: '四欄一起填', title: '沒填卡片時必填' }

function download() {
  const text = csvTemplate(active.value[0]?.id ?? 'platform_id', site.value.today ?? '2026-01-01')
  downloadCsv('tcg-radar-template.csv', text)
}
</script>

<template>
  <section>
    <h2 class="ad-h2">欄位說明</h2>
    <div class="ad-guide">
      <p>一列是一筆成交，欄位順序不限。知道是哪張卡，就填卡號、稀有度、鑑定公司、分數四欄；只有標題時，系統會從標題判斷，判斷不出來的進待審。</p>
      <button type="button" class="btn" @click="download">下載範本 CSV</button>
      <p class="sub">範本有表頭和一列虛構的示範，匯入前請刪掉那一列。</p>
    </div>
    <details class="ad-det">
      <summary>各欄的寫法與平台代號<AppIcon name="down" small /></summary>
      <AdminCsvColumns :columns="CSV_COLUMNS" :need="NEED" />
      <p class="sub ad-plats">平台代號：<template v-for="p in active" :key="p.id"><code>{{ p.id }}</code>（{{ p.name }}） </template></p>
    </details>
  </section>
</template>
