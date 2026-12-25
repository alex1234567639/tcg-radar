<script setup lang="ts">
import type { ImportRowError } from '~/types/api'

const STEP = 100
const props = defineProps<{
  record: { errorRows: number, rowErrors?: ImportRowError[], ignoredColumns: string[] }
  /** The columns of this kind of file, to show the header next to the field. */
  columns: readonly { column: string, names: readonly string[] }[]
  /** What happens when the corrected file is sent again. */
  again: string
}>()
const shown = ref(STEP)
watch(() => props.record, () => (shown.value = STEP))
const errors = computed(() => props.record.rowErrors ?? [])
// The server lists at most 1,000 problems, while errorRows counts every bad row.
const cut = computed(() => new Set(errors.value.map((e) => e.line)).size < props.record.errorRows)
const header = (column: string | null) => props.columns.find((c) => c.column === column)?.names[0]
</script>

<template>
  <div>
    <p v-if="record.ignoredColumns.length" class="ad-note">
      <AppIcon name="warn" small />
      <span>沒有讀取這些欄位：<template v-for="(name, i) in record.ignoredColumns" :key="i"><code>{{ name || '（空白欄名）' }}</code>{{ ' ' }}</template></span>
    </p>
    <section v-if="errors.length">
      <h2 class="ad-h2">錯誤 <span class="sub">{{ formatNumber(record.errorRows) }} 列，<template v-if="cut">只列出前 {{ formatNumber(errors.length) }} 筆</template><template v-else>共 {{ errors.length }} 處</template>。{{ again }}</span></h2>
      <table class="t ad-t ad-errs">
        <thead><tr><th scope="col" class="r">行</th><th scope="col">欄位</th><th scope="col">原因</th><th scope="col">檔案裡的值</th></tr></thead>
        <tbody>
          <tr v-for="(e, i) in errors.slice(0, shown)" :key="i">
            <td class="r ad-line"><span class="ad-k">行 </span>{{ e.line }}{{ e.endLine > e.line ? `–${e.endLine}` : '' }}</td>
            <td class="ad-col"><template v-if="e.column">{{ FIELD_TEXT[e.column] ?? e.column }} <code>{{ header(e.column) }}</code></template><span v-else>整列</span></td>
            <td class="ad-why">{{ inputErrorText(e.code) }}<AdminNewCardLink v-if="e.code === 'UNKNOWN_CARD'" :number="e.value" /></td>
            <td class="ad-val"><code v-if="e.value">{{ e.value }}</code><span v-else class="none">空白</span></td>
          </tr>
        </tbody>
      </table>
      <button v-if="shown < errors.length" type="button" class="btn ad-more" @click="shown += STEP">
        再顯示 {{ Math.min(STEP, errors.length - shown) }} 處，還有 {{ errors.length - shown }} 處
      </button>
    </section>
  </div>
</template>
