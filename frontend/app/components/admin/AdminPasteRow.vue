<script setup lang="ts">
import type { CardSummary } from '~/types/api'

export type PastePart = 'card' | 'date'

// The row is shared with the page on purpose: the page keeps all of them, also while another page is open.
const props = defineProps<{ row: PasteRow, today: string | null, open: PastePart | null, strict: boolean }>()
const emit = defineEmits<{ open: [part: PastePart | null], done: [], next: [] }>()

const SHOWN = 3
const root = useTemplateRef<HTMLElement>('root')
const id = `pr-${props.row.id}`
const cards = computed(() => cardsOf(props.row))
const chosen = computed(() => cardOf(props.row))
const candidates = computed(() => props.row.check?.candidates ?? [])
const doubtful = computed(() => isDoubtful(props.row))
/** Several to choose from, or one that cannot be relied on, right in the row; a certain card stands alone.
 * A card found by search takes their place. */
const inline = computed(() => candidates.value.length > (doubtful.value ? 0 : 1) && props.row.check?.verdict !== 'accepted' && !off.value && (!chosen.value || candidates.value.some((c) => c.id === props.row.cardId)))
const listed = computed(() => {
  const first = candidates.value.slice(0, SHOWN)
  return chosen.value && inline.value && !first.some((c) => c.id === props.row.cardId) ? [...first.slice(0, SHOWN - 1), chosen.value] : first
})
const errors = computed(() => rowErrors(props.row, props.today))
const errorOf = (field: string) => errors.value.find((e) => e.field === field)
// A missing date or price already shows in its place; until sending is tried it needs no more than that.
const told = computed(() => errors.value.filter((e) => props.strict || e.code !== 'MISSING_VALUE'))
const link = computed(() => safeUrl(props.row.listing.url))
const reasons = computed(() => (props.row.check?.reasons ?? []).map((r) => REASON_TEXT[r] ?? r))
const fate = computed(() => ({ sale: '收錄', review: '待審', dismiss: '略過', leave: '不送出' })[fateOf(props.row)])
const clashes = computed(() => [
  props.row.forSale && '後來貼的頁顯示這件還在賣，所以沒有勾選。確定賣掉了再勾。',
  props.row.clash.price && priceOf(props.row) === null && '兩次貼的價格不同，請填正確的',
  props.row.clash.date && !props.row.soldOn && '兩次貼的日期不同，請填正確的',
].filter(Boolean) as string[])
const off = computed(() => props.row.choice === 'dismiss' || props.row.choice === 'leave')

const at = <T extends HTMLElement>(selector: string) => root.value?.querySelector<T>(selector)
const focusTick = () => at('[data-tick]')?.focus()

async function openPart(part: PastePart) {
  emit('open', part)
  await nextTick()
  if (part === 'date') return at('[data-date]')?.focus()
  const missing = !chosen.value ? '.ad-opts input[type=radio], .ad-pick input' : !props.row.grade ? '.ad-grades input' : '.ad-opts input:checked'
  at(missing)?.focus()
}
async function close() {
  emit('open', null)
  await nextTick()
  focusTick()
}
/** The row is finished and the keyboard did it: on to the next one. A pointer stays where it is. */
function moveOn() {
  if (props.row.choice === 'sale' && priceOf(props.row) !== null) emit('next')
}
// A click made with the space bar has no click count.
let byKey = false
const onTickClick = (event: MouseEvent) => {
  byKey = event.detail === 0
}
function tick(event: Event) {
  const box = event.target as HTMLInputElement
  if (box.checked && !canRecord(props.row)) {
    box.checked = false
    openPart('card')
  }
  else {
    setChoice(props.row, box.checked ? 'sale' : null)
    if (byKey) moveOn()
  }
}
const skip = () => setChoice(props.row, off.value ? null : 'dismiss')

async function found(card: CardSummary) {
  setCard(props.row, card)
  await nextTick()
  at(props.row.grade ? '[data-done]' : '.ad-grades input')?.focus()
}
/** A card added in another tab is listed here, and still has to be chosen. */
function offer(added: CardSummary[]): boolean {
  props.row.extra.push(...added.filter((c) => !cards.value.some((k) => k.id === c.id)))
  return added.length > 0
}

// Letters and digits act only while the row's own box has the focus, so they cannot be hit while typing.
function onTickKey(event: KeyboardEvent) {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const number = inline.value && /^[1-6]$/.test(event.key) ? candidates.value[Number(event.key) - 1] : undefined
  if (number) {
    setCard(props.row, number)
    moveOn()
  }
  else if (event.key === 'Enter') openPart('card')
  else if (event.key.toLowerCase() === 'x') skip()
  else if (event.key.toLowerCase() === 'd') openPart('date')
  else return
  event.preventDefault()
}
function onEditKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey) return
  if (event.key === 'Escape') close()
  // In the search box Enter picks a card; on a link or button it presses it. A date is one value, so
  // both keys go back to its row; after a card the next row is wanted.
  else if (event.key === 'Enter' && (event.target as HTMLElement).matches('input[type=radio], input[type=checkbox], [data-date]')) {
    if (props.open === 'date') close()
    else emit('done')
  }
  else return
  event.preventDefault()
}
const setPrice = (event: Event) => {
  props.row.price = (event.target as HTMLInputElement).value
  props.row.errors = props.row.errors.filter((e) => e.field !== 'priceJpy')
}
</script>

<template>
  <li ref="root" class="ad-pr" :class="{ on: row.choice === 'sale', off, bad: told.length, open }">
    <label class="ad-tick">
      <input type="checkbox" data-tick :data-row="row.id" :checked="row.choice === 'sale'" :aria-labelledby="`${id}-t`" :aria-describedby="`${id}-c`" @click="onTickClick" @change="tick" @keydown="onTickKey">
    </label>

    <div class="ad-pr-t">
      <p :id="`${id}-t`" class="ti" lang="ja">{{ row.listing.title }}</p>
      <p class="ad-pr-m">
        <b v-if="row.listing.priceJpy !== null" class="nw">{{ formatYen(row.listing.priceJpy) }}</b>
        <input v-else class="ad-i ad-pr-p" type="text" inputmode="numeric" autocomplete="off" data-price placeholder="補價格" aria-label="價格（日圓）" :value="row.price" :aria-invalid="errorOf('priceJpy') ? true : undefined" @input="setPrice">
        <button type="button" class="ad-pr-b" :aria-expanded="open === 'date'" @click="open === 'date' ? close() : openPart('date')">
          <span class="vh">成交日 </span><span :class="{ 'tag warn': !row.soldOn && !off }">{{ row.soldOn ? formatSoldOn(row.soldOn, row.soldOnApprox, today) : '沒有成交日' }}</span>
        </button>
        <a v-if="link" class="lnk ad-tap" :href="link" target="_blank" rel="noopener noreferrer">{{ PASTE_PLATFORM_TEXT[row.listing.platformId] }}<AppIcon name="external" small /><span class="vh">（新分頁）</span></a>
        <span v-else>{{ PASTE_PLATFORM_TEXT[row.listing.platformId] }}</span>
      </p>
      <p v-if="reasons.length" class="ad-pr-w">{{ reasons.join('；') }}</p>
      <p v-if="doubtful && candidates.length && !off && !row.cardId" class="ad-pr-w">建議的卡不一定對，請看清楚再點選那張卡。</p>
      <p v-for="text in clashes" :key="text" class="ad-err"><AppIcon name="warn" small />{{ text }}</p>
      <p v-for="e in told" :key="e.field" class="ad-err"><AppIcon name="warn" small />{{ FIELD_TEXT[e.field] ?? e.field }}：{{ fieldErrorText(e) }}</p>
    </div>

    <div :id="`${id}-c`" class="ad-pr-c">
      <template v-if="open !== 'card'">
        <div v-if="inline" class="ad-opts" role="radiogroup" aria-label="候選卡片">
          <label v-for="card in listed" :key="card.id" class="ad-opt">
            <input type="radio" :name="`${id}-i`" :checked="card.id === row.cardId" @change="setCard(row, card)">
            <span class="ad-key" aria-hidden="true">{{ candidates.findIndex((c) => c.id === card.id) + 1 }}</span><AdminCard :card="card" />
          </label>
          <button v-if="candidates.length > listed.length" type="button" class="ad-pr-b lnk" @click="openPart('card')">還有 {{ candidates.length - listed.length }} 張候選</button>
        </div>
        <AdminCard v-else-if="chosen" :card="chosen" />
        <p v-else class="sub ad-pr-n">沒有對到卡片</p>
        <p class="ad-pr-g">
          <b v-if="row.grade" class="nw">{{ formatGradeLabel(row.grade) }}</b><span v-else class="tag warn">沒有分數</span>
          <button type="button" class="ad-pr-b lnk" :aria-expanded="false" @click="openPart('card')">{{ !cards.length ? '選卡' : !row.grade ? '選分數' : '改' }}<span class="vh"> {{ row.listing.title }}</span></button>
        </p>
      </template>
    </div>

    <div class="ad-pr-a">
      <span class="ad-fate">{{ fate }}</span>
      <button type="button" class="btn" @click="skip">{{ off ? '救回' : '略過' }}<span class="vh"> {{ row.listing.title }}</span></button>
      <button v-if="!off && errorOf('priceJpy')" type="button" class="btn" @click="setChoice(row, 'leave')">先不送<span class="vh"> {{ row.listing.title }}</span></button>
    </div>

    <div v-if="open" class="ad-pr-e" @keydown="onEditKey">
      <template v-if="open === 'card'">
        <div class="ad-opts" role="group" aria-label="卡片">
          <label v-for="card in cards" :key="card.id" class="ad-opt">
            <input type="radio" :name="`${id}-e`" :checked="card.id === row.cardId" @change="setCard(row, card)"><AdminCard :card="card" />
          </label>
          <AdminCardPicker :id="`${id}-find`" :label="cards.length ? '找別張卡' : '找卡片'" :missing="!cards.length" :number="titleNumber(row.listing.title)" :known="cards.map((c) => c.id)" :take="offer" @pick="found" />
        </div>
        <div role="group" aria-label="公司與分數">
          <AdminGradePicker :id="`${id}-grade`" :model-value="row.grade" :name="`${id}-grade`" @update:model-value="setGrade(row, $event)" />
        </div>
      </template>
      <div v-else class="ad-pr-day">
        <input class="ad-i date" type="date" data-date aria-label="成交日" :min="EARLIEST_SALE" :max="today ?? undefined" :value="row.soldOn" @change="setDate(row, ($event.target as HTMLInputElement).value, row.soldOn ? row.soldOnApprox : true)">
        <label class="ad-check"><input type="checkbox" :checked="row.soldOnApprox" :disabled="!row.soldOn" @change="setDate(row, row.soldOn, ($event.target as HTMLInputElement).checked)">只是大約的日期，標「約」</label>
      </div>
      <p><button type="button" class="btn" data-done @click="emit('done')">完成，下一筆</button></p>
    </div>
  </li>
</template>
