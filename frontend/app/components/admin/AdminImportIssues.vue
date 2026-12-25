<script setup lang="ts">
import type { AdminCardListData, ImportRowError } from '~/types/api'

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
// A row only says that no card was found. Asking the catalogue tells whether the number is there in the
// other rarity, which is then the one to add.
const { call } = useAdminApi()
const answers = ref<Record<string, ReturnType<typeof missingPrint>>>({})
let asking = 0
watch([errors, shown], async () => {
  const mine = ++asking
  const numbers = errors.value.slice(0, shown.value).flatMap((e) => (e.code === 'UNKNOWN_CARD' && e.value ? [e.value] : []))
  for (const number of new Set(numbers)) {
    if (number in answers.value) continue
    const answer = await call<AdminCardListData>(`/admin/cards?q=${encodeURIComponent(numberQuery(number))}`)
    if (mine !== asking) return
    if (answer.ok) answers.value[number] = missingPrint(number, answer.data.items)
  }
}, { immediate: true })
watch(() => props.record, () => (answers.value = {}), { flush: 'sync' })
const why = (e: ImportRowError) => {
  const found = e.code === 'UNKNOWN_CARD' && e.value ? answers.value[e.value] : null
  if (!found) return { text: inputErrorText(e.code), rarity: null, add: true }
  if (found.kind === 'rarity') return { text: `目錄裡有 ${e.value} ${RARITY_TEXT[found.have]}，缺${RARITY_TEXT[found.missing]}`, rarity: found.missing, add: true }
  if (found.kind === 'spelling') return { text: `目錄裡這個卡號寫成 ${found.cardNumber}，檔案多了或少了 JP`, rarity: null, add: false }
  return { text: '目錄裡現在有這張卡了，重新檢查檔案', rarity: null, add: false }
}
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
            <td class="ad-why">{{ why(e).text }}<AdminNewCardLink v-if="e.code === 'UNKNOWN_CARD' && why(e).add" :number="e.value" :rarity="why(e).rarity" /></td>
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
