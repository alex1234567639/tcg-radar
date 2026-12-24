<script setup lang="ts">
import type { ImportRecord } from '~/types/api'

// Written as a sum, so that a row that went missing would show.
const props = defineProps<{ record: ImportRecord }>()
const parts = computed(() => [
  { op: '', label: '總列數', n: props.record.totalRows, note: '不含表頭與空白列' },
  { op: '=', label: '收錄', n: props.record.acceptedRows, note: props.record.dryRun ? '會直接成為成交紀錄' : '已成為成交紀錄' },
  { op: '+', label: '需要確認', n: props.record.reviewRows, note: '進待審清單' },
  { op: '+', label: '建議略過', n: props.record.rejectedRows, note: '進待審清單' },
  { op: '+', label: '錯誤', n: props.record.errorRows, note: props.record.errorRows > 0 ? '不寫入，見下方' : '不寫入', bad: props.record.errorRows > 0 },
])
</script>

<template>
  <dl class="ad-sum">
    <div v-for="part in parts" :key="part.label" :class="{ bad: part.bad }">
      <dt>{{ part.label }}</dt>
      <dd><span v-if="part.op" class="op" aria-hidden="true">{{ part.op }}</span>{{ formatNumber(part.n) }}</dd>
      <dd class="sub">{{ part.note }}</dd>
    </div>
  </dl>
</template>
