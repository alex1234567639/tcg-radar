<script setup lang="ts">
import type { CardSummary, FieldError, ReviewItem, SuggestionData } from '~/types/api'

export interface ReviewDraft {
  /** Cards found by search, added to the candidates of the card number. */
  extra: CardSummary[]
  cardId: string | null
  grade: string | null
  note: string
}

const props = defineProps<{ item: ReviewItem, draft: ReviewDraft, platform: string, today: string | null, busy: boolean, errors: FieldError[], problem: string | null }>()
const emit = defineEmits<{ approve: [], dismiss: [] }>()
// Shared with the page on purpose: it keeps the drafts of all items.
const draft = computed(() => props.draft)

const options = computed(() => {
  const known = new Set(props.item.candidates.map((c) => c.id))
  return [...props.item.candidates, ...draft.value.extra.filter((c) => !known.has(c.id))]
})
const chosen = computed(() => options.value.find((c) => c.id === draft.value.cardId) ?? null)
// The reasons are those of the import. These are the cards they miss that have been added since.
const addedSince = computed(() => {
  const { cardNumber, rarity } = props.item.parsed
  if (!cardNumber) return []
  const near = options.value.filter((c) => sameNumber(c.cardNumber, cardNumber))
  if (props.item.reasons.includes('CARD_NUMBER_UNKNOWN')) return near
  return props.item.reasons.includes('RARITY_MISMATCH') ? near.filter((c) => c.rarity === rarity) : []
})
// The card itself, or its other rarity, is not in the catalogue.
const unlisted = computed(() => !chosen.value && !addedSince.value.length
  && (!options.value.length || props.item.reasons.includes('RARITY_MISMATCH')))
const missing = computed(() => [!chosen.value && '卡片', !draft.value.grade && '分數'].filter(Boolean).join('、'))
const link = computed(() => safeUrl(props.item.url))
const parsed = computed(() => {
  const p = props.item.parsed
  return [
    { label: '卡號', value: p.cardNumber },
    { label: '稀有度', value: p.rarity && RARITY_TEXT[p.rarity] },
    { label: '公司', value: p.gradingCompany },
    { label: '分數', value: p.grade },
  ]
})
const errorOf = (field: string) => {
  const found = props.errors.find((e) => e.field === field)
  return found ? fieldErrorText(found) : null
}

/** Offers cards of the number read from the title, without choosing one. */
function offer(cards: CardSummary[]): boolean {
  const { cardNumber } = props.item.parsed
  const fitting = cardNumber ? cards.filter((c) => sameNumber(c.cardNumber, cardNumber)) : cards
  for (const card of fitting) {
    if (!options.value.some((c) => c.id === card.id)) draft.value.extra.push(card)
  }
  return fitting.length > 0
}
// The card may have been added since the list was read, from this item or from anywhere else.
const request = useApiClient()
onMounted(async () => {
  const { cardNumber } = props.item.parsed
  if (props.item.status !== 'pending' || !cardNumber || !unlisted.value) return
  const answer = await request<SuggestionData>(`/search/suggestions?q=${encodeURIComponent(numberQuery(cardNumber))}`)
  if (answer.ok) offer(answer.data.items.map((i) => i.card))
})

function add(card: CardSummary) {
  if (!options.value.some((c) => c.id === card.id)) draft.value.extra.push(card)
  draft.value.cardId = card.id
  nextTick(() => document.getElementById('f-r-grade')?.focus())
}
const heading = useTemplateRef<HTMLElement>('heading')
const root = useTemplateRef<HTMLElement>('root')
const problemEl = useTemplateRef<HTMLElement>('problemEl')
// The buttons are disabled while sending, so focus has to be put somewhere after a failure.
const focusFailure = () => (problemEl.value ?? root.value?.querySelector<HTMLElement>('.ad-f.bad input, .ad-f.bad textarea'))?.focus()
defineExpose({ focus: () => heading.value?.focus(), focusFailure })
</script>

<template>
  <article ref="root" class="ad-item">
    <p class="ad-by">
      <AdminDatasetTag :is-demo="item.isDemo" />
      <span class="tag" :class="item.verdict === 'rejected' ? 'mute' : 'warn'">{{ VERDICT_TEXT[item.verdict] }}</span>
      <span class="sub">待審 #{{ item.id }}<template v-if="item.importId">　匯入 #{{ item.importId }}</template></span>
    </p>
    <h2 ref="heading" class="ad-title" tabindex="-1" lang="ja">{{ item.title || '（沒有標題）' }}</h2>

    <dl class="ad-facts">
      <div><dt>價格</dt><dd class="yen">{{ formatYen(item.priceJpy) }}</dd></div>
      <div><dt>成交日</dt><dd>{{ formatSoldOn(item.soldOn, item.soldOnApprox, today) }}</dd></div>
      <div><dt>平台</dt><dd>{{ platform }}</dd></div>
      <div><dt>商品編號</dt><dd class="ad-brk">{{ item.listingId }}</dd></div>
      <div class="wide">
        <dt>原連結</dt>
        <dd class="ad-brk">
          <a v-if="link" class="lnk ad-tap" :href="link" target="_blank" rel="noopener noreferrer">{{ item.url }}<AppIcon name="external" small /><span class="vh">（新分頁）</span></a>
          <template v-else>{{ item.url }}<span class="sub">（不是一般網址，不提供連結）</span></template>
        </dd>
      </div>
    </dl>

    <div class="ad-read">
      <div>
        <h3>為什麼要審</h3>
        <ul class="ad-list"><li v-for="r in item.reasons" :key="r">{{ REASON_TEXT[r] ?? r }}</li></ul>
        <p v-if="item.status === 'pending' && addedSince.length" class="ad-since">這是匯入當時的原因。目錄裡現在已經有 {{ addedSince.map((c) => `${c.cardNumber} ${RARITY_TEXT[c.rarity]}`).join('、') }}，請在下面選。</p>
      </div>
      <div>
        <h3>從標題讀到的</h3>
        <dl class="ad-parsed">
          <div v-for="p in parsed" :key="p.label"><dt>{{ p.label }}</dt><dd :class="{ none: !p.value }">{{ p.value || '讀不到' }}</dd></div>
        </dl>
      </div>
    </div>

    <form v-if="item.status === 'pending'" novalidate @submit.prevent="emit('approve')">
      <AdminField label="卡片" name="r-card" group :error="errorOf('cardId')">
        <div class="ad-opts">
          <label v-for="card in options" :key="card.id" class="ad-opt">
            <input v-model="draft.cardId" type="radio" name="r-card" :value="card.id"><AdminCard :card="card" />
          </label>
          <p v-if="!options.length" class="sub">站上沒有對得到的卡。用搜尋找，或先新增這張卡。</p>
          <AdminCardPicker id="f-r-find" :label="options.length ? '找別張卡' : '找卡片'" :missing="unlisted" :number="item.parsed.cardNumber" :known="options.map((c) => c.id)" :take="offer" @pick="add" />
        </div>
      </AdminField>
      <AdminField v-slot="f" label="公司與分數" name="r-grade" group :error="errorOf('grade')">
        <AdminGradePicker :id="f.id" v-model="draft.grade" name="r-grade" />
      </AdminField>
      <AdminField v-slot="f" label="附註" name="r-note" optional :error="errorOf('note')">
        <textarea :id="f.id" v-model="draft.note" class="ad-i" rows="1" maxlength="1000" :aria-describedby="f.describedby" :aria-invalid="f.invalid" />
      </AdminField>

      <div class="ad-decide">
        <p v-if="problem" ref="problemEl" class="ad-box bad" role="alert" tabindex="-1"><AppIcon name="warn" /><span>{{ problem }}</span></p>
        <p class="ad-will">
          <template v-if="!missing && chosen && draft.grade">
            收錄成 <b>{{ pickName(chosen.names, 'zh-TW').text }}</b> {{ chosen.cardNumber }} <b>{{ RARITY_TEXT[chosen.rarity] }} {{ formatGradeLabel(draft.grade) }}</b>，{{ item.isDemo ? '示範資料' : '真實成交' }}
          </template>
          <template v-else>核准前還要選{{ missing }}</template>
        </p>
        <div class="ad-btns">
          <button type="submit" class="btn pri" :disabled="busy">核准並收錄</button>
          <button type="button" class="btn" :disabled="busy" @click="emit('dismiss')">略過</button>
        </div>
      </div>
    </form>

    <dl v-else class="ad-facts ad-outcome">
      <div><dt>結果</dt><dd><b>{{ REVIEW_STATUS_TEXT[item.status] }}</b></dd></div>
      <div v-if="item.saleId"><dt>收錄為</dt><dd><NuxtLink class="lnk ad-tap" :to="`/admin/sales/${item.saleId}`">成交 #{{ item.saleId }}</NuxtLink></dd></div>
      <div v-if="item.resolvedAt"><dt>處理時間（東京）</dt><dd>{{ formatTokyoTime(item.resolvedAt, today) }}</dd></div>
      <div class="wide"><dt>附註</dt><dd class="ad-brk">{{ item.note || '沒有' }}</dd></div>
    </dl>
  </article>
</template>
