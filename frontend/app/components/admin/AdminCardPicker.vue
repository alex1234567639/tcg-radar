<script setup lang="ts">
import type { CardSummary, SuggestionData } from '~/types/api'

const props = defineProps<{
  id: string
  label?: string
  describedby?: string
  invalid?: boolean
  /** The card is known not to be listed: offer to add it, with its number when that is known. */
  missing?: boolean
  number?: string | null
  /** Cards the form already offers, so that only a new one counts as added. */
  known?: string[]
  /** The form lists a newly added card itself: true when it did. */
  take?: (cards: CardSummary[]) => boolean
}>()
const emit = defineEmits<{ pick: [card: CardSummary] }>()
const request = useApiClient()

const keyword = ref('')
const found = shallowRef<SuggestionData | null>(null)
const failed = ref(false)
const open = ref(false)
const active = ref(-1)
const listId = `${props.id}-list`
const composing = ref(false)
const inputEl = useTemplateRef<HTMLInputElement>('inputEl')
let timer: ReturnType<typeof setTimeout> | undefined
let latest = 0

const items = computed(() => found.value?.items ?? [])
// Two rarities under one number are easy to mix up, so say it before the choice is made.
const twins = computed(() => new Set(items.value.map((i) => i.card.cardNumber)).size < items.value.length)
const nothing = computed(() => found.value?.items.length === 0)
const status = computed(() => {
  if (!open.value && !nothing.value) return ''
  if (failed.value) return '搜尋失敗，再打一個字重試'
  if (!found.value) return ''
  if (items.value.length === 0) return '沒有找到。英數要打兩個字以上，也可以打卡號或日文名。站上還沒有的話，先新增這張卡'
  const more = found.value.total - items.value.length
  return `${found.value.total} 張${more > 0 ? `，只列前 ${items.value.length} 張，再多打幾個字` : ''}${twins.value ? '。有同卡號的浮雕與雷射，看清楚右邊再選' : ''}`
})

function schedule() {
  clearTimeout(timer)
  latest++
  arrived.value = false
  if (composing.value) return
  timer = setTimeout(search, 200)
}
async function search() {
  const mine = ++latest
  const q = keyword.value.trim()
  if (!q) {
    found.value = null
    open.value = false
    return
  }
  const answer = await request<SuggestionData>(`/search/suggestions?q=${encodeURIComponent(q)}`)
  if (mine !== latest) return
  failed.value = !answer.ok
  found.value = answer.ok ? answer.data : null
  active.value = -1
  // The list floats over the page and closes on leaving the box: opened elsewhere, nothing would close it.
  open.value = document.activeElement === inputEl.value
}
function onFocus() {
  open.value = found.value !== null
  arrived.value = false
}
function clear() {
  keyword.value = ''
  found.value = null
  open.value = false
  arrived.value = false
}
function pick(card: CardSummary) {
  latest++
  clearTimeout(timer)
  clear()
  emit('pick', card)
}
function onKey(event: KeyboardEvent) {
  if (event.isComposing || composing.value) return
  const count = items.value.length
  if (event.key === 'Enter') {
    // Never submits the form around it. A single result needs no arrow key.
    event.preventDefault()
    const at = active.value >= 0 ? active.value : count === 1 ? 0 : -1
    if (open.value && items.value[at]) pick(items.value[at].card)
  }
  else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count > 0) {
    event.preventDefault()
    if (!open.value) open.value = true
    active.value = event.key === 'ArrowDown' ? (active.value + 1) % count : (active.value <= 0 ? count : active.value) - 1
  }
  else if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    open.value = false
  }
}
// The card is added in another tab. Coming back looks for it again, so it only has to be picked. Focus
// is not moved: a line says that it is there.
const adding = ref(false)
const arrived = ref(false)
let before = new Set<string>()
function leave() {
  adding.value = true
  before = new Set([...(props.known ?? []), ...items.value.map((i) => i.card.id)])
  if (!keyword.value.trim() && props.number) keyword.value = props.number
}
async function comeBack() {
  if (!adding.value || document.visibilityState !== 'visible') return
  await search()
  const added = items.value.map((i) => i.card).filter((c) => !before.has(c.id))
  // Not saved yet: look again next time.
  if (!added.length) return
  adding.value = false
  if (props.take?.(added)) clear()
  else arrived.value = !open.value
}
onMounted(() => document.addEventListener('visibilitychange', comeBack))
onBeforeUnmount(() => {
  clearTimeout(timer)
  document.removeEventListener('visibilitychange', comeBack)
})
</script>

<template>
  <div class="ad-pick">
    <input
      :id="id"
      ref="inputEl"
      v-model="keyword"
      class="ad-i"
      type="text"
      role="combobox"
      autocomplete="off"
      :spellcheck="false"
      maxlength="100"
      :placeholder="`${label ? `${label}：` : ''}卡名、卡號或俗稱`"
      aria-autocomplete="list"
      :aria-label="label"
      :aria-expanded="open && items.length > 0"
      :aria-controls="listId"
      :aria-activedescendant="active >= 0 ? `${listId}-${active}` : undefined"
      :aria-describedby="describedby"
      :aria-invalid="invalid || undefined"
      @input="schedule"
      @compositionstart="composing = true"
      @compositionend="composing = false; schedule()"
      @keydown="onKey"
      @focus="onFocus"
      @blur="open = false"
    >
    <div v-show="open || nothing" class="ad-pop" :class="{ empty: nothing }">
      <p class="sub" role="status">{{ status }}</p>
      <ul :id="listId" role="listbox" aria-label="搜尋結果">
        <li
          v-for="(item, i) in items"
          :id="`${listId}-${i}`"
          :key="item.card.id"
          role="option"
          :aria-selected="i === active"
          :class="{ on: i === active }"
          @mousedown.prevent
          @click="pick(item.card)"
          @mousemove="active = i"
        >
          <AdminCard :card="item.card" />
        </li>
      </ul>
    </div>
    <p v-if="arrived && !open" class="sub" role="status">找到剛新增的卡了，點上面的搜尋框挑選。</p>
    <AdminNewCardLink v-if="nothing || missing" :number="readCardNumber(keyword) ?? number ?? null" @click="leave" />
  </div>
</template>
