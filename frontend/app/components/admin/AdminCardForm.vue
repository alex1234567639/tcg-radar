<script setup lang="ts">
import type { AdminCard, AdminCardListData, ApiFailure, CardConfirmation, FieldError, OtherRarities } from '~/types/api'

// The one form for a new card and for an existing one (`card`). It checks, asks and sends; the page
// decides what happens after `saved`.
const props = defineProps<{ card?: AdminCard, conflicts?: CardFieldKey[] }>()
const draft = defineModel<CardForm>('draft', { required: true })
const emit = defineEmits<{ saved: [card: AdminCard], stale: [current: AdminCard], restored: [] }>()
const { call } = useAdminApi()

// ---------- what the catalogue already has under this number ----------
const number = computed(() => readCardNumber(draft.value.cardNumber))
const setCode = computed(() => number.value?.split('-')[0] ?? null)
const found = shallowRef<{ number: string, siblings: AdminCard[], series: KnownSeries } | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let latest = 0
async function look() {
  clearTimeout(timer)
  const mine = ++latest
  const wanted = number.value
  if (!wanted || found.value?.number === wanted) return
  const code = wanted.split('-')[0]!
  const list = async (q: string, page = 1) => {
    const answer = await call<AdminCardListData>(`/admin/cards?q=${encodeURIComponent(q)}&page=${page}`)
    return answer.ok ? answer.data : null
  }
  const others = (cards: AdminCard[] = []) => cards.filter((c) => c.id !== props.card?.id)
  const near = others((await list(numberQuery(wanted)))?.items)
  const siblings = near.filter((c) => sameNumber(c.cardNumber, wanted))
  // All of the set, because it may have several series. The search also matches other codes and names.
  const mates = [...siblings]
  for (let page = 1; mine === latest; page++) {
    const data = await list(`${code}-`, page)
    mates.push(...others(data?.items))
    if (!data || page >= data.pageCount) break
  }
  if (mine !== latest) return
  const series = knownSeries(wanted, mates)
  found.value = { number: wanted, siblings, series }
  // The line below the field says where it comes from.
  fillSeries(draft.value, wanted, series, props.card)
}
watch(() => typedSetCode(draft.value.cardNumber), () => dropStaleSeries(draft.value))
watch(number, () => {
  clearTimeout(timer)
  latest++
  // Never kept for later: the card just added is one of the answers now.
  found.value = null
  timer = setTimeout(look, 300)
}, { immediate: true })
onBeforeUnmount(() => {
  clearTimeout(timer)
  latest++
})
const known = computed(() => (found.value && found.value.number === number.value ? found.value : null))
const siblings = computed(() => known.value?.siblings ?? [])
const twin = computed(() => siblings.value.find((c) => draft.value.rarity && c.rarity !== draft.value.rarity) ?? null)
const canCopy = computed(() => !props.card && twin.value && !draft.value.zh && !draft.value.ja && !draft.value.en)
function copyTwin() {
  const from = cardToForm(twin.value!)
  Object.assign(draft.value, { zh: from.zh, ja: from.ja, en: from.en, aliases: from.aliases, glyph: from.glyph })
  document.getElementById('f-names.zh-TW')?.focus()
}

const seriesNote = computed(() => {
  if (!known.value) return null
  const { twin: same, inSet } = known.value.series
  if (same) return draft.value.series === same ? `同卡號的另一種稀有度是第 ${same} 期，兩張一定同期。` : `同卡號的另一種稀有度目前是第 ${same} 期，兩張一定同期，改了會一起改，${verb.value}時會再問一次。`
  if (inSet.length > 1) return `${setCode.value} 系列的卡分屬第 ${inSet.join('、')} 期，請照這張卡選。`
  if (!inSet.length) return null
  return draft.value.series === inSet[0] || !draft.value.series ? `${setCode.value} 系列的其他卡是第 ${inSet[0]} 期。` : `${setCode.value} 系列的其他卡是第 ${inSet[0]} 期，和這張不同，請確認。`
})

// Once the other rarity is listed there is only one true answer, so the choice is closed. What was
// chosen before is kept, for when the number changes again.
const other = computed<OtherRarities>({
  get: () => (twin.value ? 'exist' : draft.value.otherRarities),
  set: (value) => (draft.value.otherRarities = value),
})

// ---------- sending ----------
const errors = ref<FieldError[]>([])
const notice = ref<{ text: string, cardId?: string } | null>(null)
const toFix = ref(false)
const busy = ref(false)
const formEl = useTemplateRef<HTMLFormElement>('formEl')
const messageEl = useTemplateRef<HTMLElement>('messageEl')
const confirmEl = useTemplateRef<{ ask: () => Promise<boolean> }>('confirmEl')
const questions = ref<CardConfirmation[]>([])
const renewed = ref(false)
const verb = computed(() => (props.card ? '儲存' : '新增'))
const message = computed(() => toFix.value && errors.value.length
  ? { text: `還沒有${verb.value}，有 ${errors.value.length} 欄要修正。` }
  : notice.value)
onRelogin(() => {
  if (notice.value?.text === EXPIRED_TEXT) notice.value.text = RELOGGED_TEXT
})

const errorOf = (field: string) => {
  const error = errors.value.find((e) => e.field === field)
  if (!error) return null
  return error.code === 'DUPLICATE_CARD' ? '這個卡號和稀有度已經有一張卡' : fieldErrorText(error)
}
const clear = (...fields: string[]) => {
  errors.value = errors.value.filter((e) => !fields.includes(e.field))
}
// An error goes away as soon as its field is touched. One name is enough to answer "no name at all".
watch(() => draft.value.cardNumber, () => clear('cardNumber'))
watch(() => draft.value.rarity, () => clear('rarity', 'cardNumber'))
watch(() => draft.value.series, () => clear('series'))
watch(other, () => clear('otherRarities'))
watch(() => draft.value.zh, () => clear('names.zh-TW'))
watch(() => draft.value.ja, () => clear('names.ja'))
watch(() => draft.value.en, () => clear('names.en'))
watch(() => [draft.value.zh, draft.value.ja, draft.value.en], () => {
  errors.value = errors.value.filter((e) => e.code !== 'MISSING_NAME')
})
watch(() => [draft.value.aliases, draft.value.aliasText], () => clear('aliases'))
watch(() => draft.value.glyph, () => clear('plateGlyphOverride'))

async function fail(list: FieldError[]) {
  errors.value = list
  toFix.value = true
  await nextTick()
  const first = formEl.value?.querySelector('.ad-f.bad')
  const control = first?.querySelector<HTMLElement>('input:checked') ?? first?.querySelector<HTMLElement>('input:enabled')
  ;(control ?? messageEl.value)?.focus()
}
async function tell(text: string, cardId?: string) {
  notice.value = { text, cardId }
  await nextTick()
  messageEl.value?.focus()
}

const changed = computed(() => (props.card ? changedFields({ ...draft.value, otherRarities: other.value }, props.card) : []))
const idle = computed(() => Boolean(props.card) && !changed.value.length)

async function submit() {
  if (busy.value || idle.value) return
  notice.value = null
  toFix.value = false
  errors.value = []
  busy.value = true
  // Sent right after typing the number: whether the other rarity is listed must be known first.
  await look()
  const { errors: wrong, body } = checkCard({ ...draft.value, otherRarities: other.value })
  if (!body) {
    busy.value = false
    return fail(wrong)
  }

  // Each question goes back exactly as it was asked, numbers included.
  let confirm: CardConfirmation[] = []
  for (;;) {
    busy.value = true
    const answer = await call<AdminCard>(props.card ? `/admin/cards/${props.card.id}` : '/admin/cards', {
      method: props.card ? 'PUT' : 'POST',
      body: { ...body, confirm, ...(props.card && { version: props.card.version }) },
    })
    busy.value = false
    if (answer.ok) {
      emit('saved', answer.data)
      // The series of its other rarity may have changed with it.
      found.value = null
      if (props.card) look()
      return
    }
    if (answer.error.code !== 'CONFIRMATION_REQUIRED') return refused(answer.error, body)
    // What was agreed to no longer applies and nothing is left to ask.
    if (answer.error.details.length === 0 && confirm.length > 0) {
      confirm = []
      continue
    }
    // Asked again when the catalogue changed meanwhile: the numbers shown must be the ones agreed to.
    renewed.value = confirm.length > 0 && JSON.stringify(confirm) !== JSON.stringify(answer.error.details)
    questions.value = answer.error.details as CardConfirmation[]
    await nextTick()
    if (!await confirmEl.value!.ask()) return tell(`沒有${verb.value}，填好的內容都還在。`)
    confirm = questions.value
  }
}
async function refused(error: ApiFailure, body: { cardNumber: string, rarity: 'relief' | 'holographic' }) {
  if (error.code === 'CARD_CHANGED') {
    emit('stale', (error.details[0] as { card: AdminCard }).card)
    found.value = null
    await nextTick()
    return look()
  }
  if (error.code === 'DUPLICATE_CARD') {
    errors.value = [{ field: 'cardNumber', code: 'DUPLICATE_CARD', value: body.cardNumber }]
    const { cardId } = (error.details[0] ?? {}) as { cardId?: string }
    return tell(`沒有${verb.value}：${body.cardNumber} ${RARITY_TEXT[body.rarity]}已經在目錄裡。`, cardId)
  }
  if (error.code === 'VALIDATION_FAILED') return fail(error.details as FieldError[])
  if (error.code === 'CARD_NOT_FOUND') return tell('這張卡已經被刪除，沒有儲存。')
  return tell(cardFailureText(error))
}
function restore() {
  draft.value = cardToForm(props.card!)
  errors.value = []
  notice.value = null
  emit('restored')
  moveFocus(document.getElementById('f-cardNumber'))
}

// ---------- changed both here and elsewhere ----------
/** What the card says now, for a field that both sides changed and that still differs. */
function theirs(key: CardFieldKey): string | null {
  const card = props.card
  if (!card || !props.conflicts?.includes(key) || sameField(draft.value, cardToForm(card), key)) return null
  return fieldValueText(card, key)
}
function take(key: CardFieldKey) {
  const now = cardToForm(props.card!)
  Object.assign(draft.value, { [key]: now[key] })
  if (key === 'aliases') draft.value.aliasText = ''
  if (key === 'series') draft.value.seriesFrom = now.seriesFrom
}

const glyph = computed(() => shownGlyph(draft.value) || null)
const NAMES = [
  { key: 'zh', field: 'names.zh-TW', label: '中文名', lang: undefined },
  { key: 'ja', field: 'names.ja', label: '日文名', lang: 'ja' },
  { key: 'en', field: 'names.en', label: '英文名', lang: 'en' },
] as const
const OTHERS = ['unknown', 'exist', 'none'] as const
</script>

<template>
  <form ref="formEl" novalidate @submit.prevent="submit">
    <div class="ad-live" role="status">
      <p v-if="message" ref="messageEl" class="ad-box bad" tabindex="-1"><AppIcon name="warn" /><span>{{ message.text }}<NuxtLink v-if="'cardId' in message && message.cardId" class="lnk ad-tap ad-go" :to="`/admin/cards/${message.cardId}`">看那張卡</NuxtLink></span></p>
      <slot v-else name="notice" />
    </div>

    <AdminField v-slot="f" label="卡號" name="cardNumber" :error="errorOf('cardNumber')">
      <input :id="f.id" v-model="draft.cardNumber" class="ad-i ad-num" type="text" autocomplete="off" spellcheck="false" autocapitalize="characters" maxlength="40" placeholder="DEMO2-JP001" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
      <p v-if="number && number !== draft.cardNumber.trim()" class="sub">會存成 {{ number }}</p>
      <AdminTheirs :value="theirs('cardNumber')" @take="take('cardNumber')" />
      <div v-if="siblings.length" class="ad-near">
        <span class="sub">{{ card ? '同卡號還有' : '目錄裡已有' }}</span>
        <NuxtLink v-for="s in siblings" :key="s.id" class="lnk ad-tap" :to="`/admin/cards/${s.id}`">{{ s.cardNumber }} {{ RARITY_TEXT[s.rarity] }}</NuxtLink>
        <button v-if="canCopy" type="button" class="btn" @click="copyTwin">帶入它的卡名與俗稱</button>
      </div>
    </AdminField>

    <AdminField v-slot="f" label="稀有度" name="rarity" group :error="errorOf('rarity')">
      <div class="ad-two">
        <label v-for="(r, i) in (['relief', 'holographic'] as const)" :key="r" class="ad-r">
          <input :id="i ? undefined : f.id" v-model="draft.rarity" type="radio" name="rarity" :value="r"><span><span class="rar" :class="r"><i />{{ RARITY_TEXT[r] }}</span></span>
        </label>
      </div>
      <AdminTheirs :value="theirs('rarity')" @take="take('rarity')" />
    </AdminField>

    <AdminField v-slot="f" label="期別" name="series" group :error="errorOf('series')">
      <div class="ad-six">
        <label v-for="(n, i) in SERIES" :key="n" class="ad-r">
          <!-- click, not change: confirming the filled-in one also makes it the owner's choice. -->
          <input :id="i ? undefined : f.id" v-model="draft.series" type="radio" name="series" :value="n" @click="draft.seriesFrom = null"><span>{{ n }} 期</span>
        </label>
      </div>
      <AdminTheirs :value="theirs('series')" @take="take('series')" />
      <p v-if="seriesNote" class="sub">{{ seriesNote }}</p>
    </AdminField>

    <AdminField
      v-slot="f" label="其他稀有度" name="otherRarities" group :error="errorOf('otherRarities')"
      hint="這個卡號有沒有印過別種稀有度，本站不收的也算。只有選「確定沒有」，標題沒寫稀有度的成交才會自動收錄；選另外兩種，那些成交會進待審，由你決定。"
    >
      <div class="ad-three">
        <label v-for="(o, i) in OTHERS" :key="o" class="ad-r">
          <input :id="i ? undefined : f.id" v-model="other" type="radio" name="otherRarities" :value="o" :disabled="twin !== null"><span>{{ OTHER_RARITIES_TEXT[o] }}</span>
        </label>
      </div>
      <AdminTheirs :value="theirs('otherRarities')" @take="take('otherRarities')" />
      <p v-if="twin" class="sub">同卡號的{{ RARITY_TEXT[twin.rarity] }}已經在目錄裡，所以一定是「還有別種」。</p>
    </AdminField>

    <AdminField v-for="n in NAMES" :key="n.key" v-slot="f" :label="n.label" :name="n.field" :error="errorOf(n.field)" :hint="n.key === 'zh' ? '三個語系至少填一個' : undefined">
      <input :id="f.id" v-model="draft[n.key]" class="ad-i" type="text" autocomplete="off" :lang="n.lang" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
      <AdminTheirs :value="theirs(n.key)" @take="take(n.key)" />
    </AdminField>

    <AdminField v-slot="f" label="俗稱" name="aliases" optional :error="errorOf('aliases')" hint="搜尋時也找得到。打一個按 Enter 加入，最多 20 個">
      <AdminAliases :id="f.id" v-model="draft.aliases" v-model:text="draft.aliasText" :describedby="f.describedby" :invalid="f.invalid" />
      <AdminTheirs :value="theirs('aliases')" @take="take('aliases')" />
    </AdminField>

    <AdminField v-slot="f" label="代表字" name="plateGlyphOverride" optional :error="errorOf('plateGlyphOverride')">
      <div class="ad-glyph">
        <div>
          <input :id="f.id" v-model="draft.glyph" class="ad-i" type="text" autocomplete="off" :placeholder="defaultGlyph(draft)" :aria-describedby="`${f.id}-now ${f.describedby ?? ''}`" :aria-invalid="f.invalid">
          <p :id="`${f.id}-now`" class="sub">
            <template v-if="draft.glyph.trim()">用你指定的字</template>
            <template v-else-if="defaultGlyph(draft)">沒填，會用中文名第一個字「{{ defaultGlyph(draft) }}」</template>
            <template v-else>沒有中文名，也沒有代表字，牌上會是空的</template>
          </p>
        </div>
        <ul class="ad-plates" aria-hidden="true">
          <li v-for="r in (['relief', 'holographic'] as const)" :key="r" :class="{ on: draft.rarity === r }"><RarityPlate :glyph="glyph" :rarity="r" :size="80" /><span>{{ RARITY_TEXT[r] }}</span></li>
        </ul>
      </div>
      <AdminTheirs :value="theirs('glyph')" @take="take('glyph')" />
    </AdminField>

    <div class="ad-acts">
      <button type="submit" class="btn pri" :disabled="busy || idle">{{ busy ? `${verb}中…` : card ? '儲存修改' : '新增卡片' }}</button>
      <button v-if="card && !idle" type="button" class="btn" :disabled="busy" @click="restore">還原</button>
      <span class="sub">{{ !card ? '在卡號或卡名欄按 Enter 也會送出' : idle ? '沒有修改' : `改了${changed.join('、')}，還沒儲存` }}</span>
    </div>

    <AdminConfirm ref="confirmEl" title="這會影響其他資料" :yes="`確定${verb}`">
      <p v-if="renewed" role="alert"><b>確認之前資料又變了，數字和剛才不一樣。</b>下面是目前的情況。</p>
      <ul class="ad-list">
        <li v-for="q in questions" :key="q.code">
          <template v-if="q.code === 'CHANGES_TWIN_SERIES'">同卡號的 <b>{{ q.cardNumber }} {{ RARITY_TEXT[q.rarity] }}</b> 會一起從第 {{ q.fromSeries }} 期改成<b>第 {{ q.toSeries }} 期</b>。</template>
          <template v-else>這張卡的 <b>{{ formatNumber(q.saleCount) }} 筆成交</b>會跟著變成 <b>{{ number }} {{ draft.rarity && RARITY_TEXT[draft.rarity] }}</b> 的成交。</template>
        </li>
      </ul>
    </AdminConfirm>
  </form>
</template>
