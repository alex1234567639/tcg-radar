<script setup lang="ts">
import type { PastePart } from './AdminPasteRow.vue'

const props = defineProps<{ kind: PasteGroup, title: string, note: string, rows: PasteRow[], today: string | null, open: { id: number, part: PastePart } | null, strict: boolean }>()
const emit = defineEmits<{ open: [at: { id: number, part: PastePart } | null], done: [row: PasteRow], next: [row: PasteRow] }>()

// Ticking the whole group only reaches rows with one card on screen whose suggestion can be relied on.
const kept = computed(() => props.rows.filter((r) => r.choice === 'sale' || r.choice === null))
const whole = computed(() => kept.value.filter((r) => canRecord(r) && !isDoubtful(r) && !isClashed(r)))
const ticked = computed(() => whole.value.filter((r) => r.choice === 'sale').length)
const single = computed(() => (props.kind === 'ready' || props.kind === 'confirm') && whole.value.length > 1)
const rest = computed(() => {
  const open = kept.value.filter((r) => r.choice === null)
  const clashed = open.filter(isClashed).length
  const doubtful = open.filter((r) => !isClashed(r) && isDoubtful(r)).length
  const several = open.filter((r) => !isClashed(r) && !isDoubtful(r) && !canRecord(r)).length
  return [
    several && `${several} 筆有兩張以上的候選`,
    doubtful && `${doubtful} 筆的建議不可靠（稀有度或卡名和標題對不上）`,
    clashed && `${clashed} 筆兩次貼的內容不同`,
  ].filter(Boolean).join('，')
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
    <p v-else-if="rest && (kind === 'ready' || kind === 'confirm')" class="sub ad-rest">{{ rest }}，要逐筆選</p>
    <ul>
      <AdminPasteRow v-for="row in rows" :key="row.id" :row="row" :today="today" :strict="strict" :open="open?.id === row.id ? open.part : null" @open="emit('open', $event && { id: row.id, part: $event })" @done="emit('done', row)" @next="emit('next', row)" />
    </ul>
  </section>
</template>
