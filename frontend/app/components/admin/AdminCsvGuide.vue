<script setup lang="ts">
import type { AdminPlatformsData } from '~/types/api'

const site = useSiteState()
const { data: platforms } = useAdminGet<AdminPlatformsData>('/admin/platforms')
const active = computed(() => (platforms.value?.items ?? []).filter((p) => p.isActive))
const NEED = { always: '必填', card: '四欄一起填', title: '沒填卡片時必填' }

function download() {
  const text = csvTemplate(active.value[0]?.id ?? 'platform_id', site.value.today ?? '2026-01-01')
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'tcg-radar-template.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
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
      <table class="t ad-t ad-cols">
        <thead><tr><th scope="col">欄位</th><th scope="col">是否必填</th><th scope="col">寫法</th><th scope="col">也可以用的欄名</th></tr></thead>
        <tbody>
          <tr v-for="c in CSV_COLUMNS" :key="c.column">
            <th scope="row"><code>{{ c.names[0] }}</code></th>
            <td class="nw">{{ NEED[c.need] }}</td>
            <td>{{ c.format }}</td>
            <td class="sub">{{ c.names.slice(1).join('、') }}</td>
          </tr>
        </tbody>
      </table>
      <p class="sub ad-plats">平台代號：<template v-for="p in active" :key="p.id"><code>{{ p.id }}</code>（{{ p.name }}） </template></p>
    </details>
  </section>
</template>
