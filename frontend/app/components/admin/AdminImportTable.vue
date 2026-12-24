<script setup lang="ts">
import type { ImportRecord } from '~/types/api'

defineProps<{ items: ImportRecord[], today: string | null }>()
</script>

<template>
  <table class="t ad-t ad-imps">
    <thead>
      <tr>
        <th scope="col">檔名</th><th scope="col">時間（東京）</th><th scope="col">種類</th><th scope="col" class="r">總列數</th>
        <th scope="col" class="r">收錄</th><th scope="col" class="r">需要確認</th><th scope="col" class="r">建議略過</th><th scope="col" class="r">錯誤</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="r in items" :key="r.id!">
        <th scope="row"><NuxtLink class="lnk ad-tap" :to="`/admin/imports/${r.id}`">{{ r.fileName || `匯入 #${r.id}` }}</NuxtLink></th>
        <td class="nw">{{ formatTokyoTime(r.createdAt, today) }}</td>
        <td><AdminDatasetTag :is-demo="r.isDemo" /></td>
        <td class="r"><span class="ad-k">總列數 </span>{{ formatNumber(r.totalRows) }}</td>
        <td class="r"><span class="ad-k">收錄 </span><b>{{ formatNumber(r.acceptedRows) }}</b></td>
        <td class="r"><span class="ad-k">確認 </span>{{ formatNumber(r.reviewRows) }}</td>
        <td class="r"><span class="ad-k">略過 </span>{{ formatNumber(r.rejectedRows) }}</td>
        <td class="r"><span class="ad-k">錯誤 </span><span :class="{ 'tag warn': r.errorRows > 0 }">{{ formatNumber(r.errorRows) }}</span></td>
      </tr>
    </tbody>
  </table>
</template>
