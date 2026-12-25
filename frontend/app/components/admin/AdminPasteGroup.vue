<script setup lang="ts">
import type { PastePart } from './AdminPasteRow.vue'

const props = defineProps<{ kind: PasteGroup, title: string, note: string, rows: PasteRow[], today: string | null, open: { id: number, part: PastePart } | null, strict: boolean }>()
const emit = defineEmits<{ open: [at: { id: number, part: PastePart } | null], done: [row: PasteRow] }>()

// Ticking the whole group only reaches rows with one card on screen that the title does not contradict.
const kept = computed(() => props.rows.filter((r) => r.choice === 'sale' || r.choice === null))
const whole = computed(() => kept.value.filter((r) => canRecord(r) && !isDoubtful(r)))
const ticked = computed(() => whole.value.filter((r) => r.choice === 'sale').length)
const single = computed(() => (props.kind === 'ready' || props.kind === 'confirm') && whole.value.length > 1)
const rest = computed(() => {
  const open = kept.value.filter((r) => r.choice === null)
  const several = open.filter((r) => !canRecord(r)).length
  const doubtful = open.filter((r) => canRecord(r) && isDoubtful(r)).length
  return [several && `${several} 筆有兩張以上的候選`, doubtful && `${doubtful} 筆的稀有度和標題不合`].filter(Boolean).join('，')
})
const box = useTemplateRef<HTMLInputElement>('box')
watchEffect(() => {
  if (box.value) box.value.indeterminate = ticked.value > 0 && ticked.value < whole.value.length
}, { flush: 'post' })
function tickAll() {
  const choice = ticked.value < whole.value.length ? 'sale' : null
  for (const row of whole.value) setChoice(row, choice)
}
</script>

<template>
  <section :id="`pg-${kind}`" class="ad-pg">
    <h2 class="ad-h2" tabindex="-1">{{ title }} {{ rows.length }} 筆 <span class="sub">{{ note }}</span></h2>
    <div v-if="single" class="ad-all">
      <label class="ad-check"><input ref="box" type="checkbox" data-tick :checked="ticked === whole.length" @change="tickAll"><b>整組勾選（{{ whole.length }} 筆）</b></label>
      <span v-if="rest" class="sub">{{ rest }}，要逐筆選</span>
    </div>
    <ul>
      <AdminPasteRow v-for="row in rows" :key="row.id" :row="row" :today="today" :strict="strict" :open="open?.id === row.id ? open.part : null" @open="emit('open', $event && { id: row.id, part: $event })" @done="emit('done', row)" />
    </ul>
  </section>
</template>
