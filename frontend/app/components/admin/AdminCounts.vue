<script setup lang="ts">
import type { ImportRecord } from '~/types/api'

const props = defineProps<{ record: ImportRecord }>()
// Pasted rows were decided one by one: nothing in them is an error or still a suggestion.
const parts = computed(() => props.record.source === 'paste'
  ? [
      { op: '', label: '貼上', n: props.record.totalRows, note: '這次送出的筆數' },
      { op: '=', label: '收錄', n: props.record.acceptedRows, note: '已成為成交紀錄' },
      { op: '+', label: '待審', n: props.record.reviewRows, note: '進待審清單' },
      { op: '+', label: '略過', n: props.record.rejectedRows, note: '再貼到也不會出現' },
    ]
  : [
      { op: '', label: '總列數', n: props.record.totalRows, note: '不含表頭與空白列' },
      { op: '=', label: '收錄', n: props.record.acceptedRows, note: props.record.dryRun ? '會直接成為成交紀錄' : '已成為成交紀錄' },
      { op: '+', label: '需要確認', n: props.record.reviewRows, note: '進待審清單' },
      { op: '+', label: '建議略過', n: props.record.rejectedRows, note: '進待審清單' },
      { op: '+', label: '錯誤', n: props.record.errorRows, note: props.record.errorRows > 0 ? '不寫入，見下方' : '不寫入', bad: props.record.errorRows > 0 },
    ])
</script>

<template>
  <AdminSum :parts="parts" />
</template>
