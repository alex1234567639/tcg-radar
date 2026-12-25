<script setup lang="ts">
import type { AdminPlatformsData, ApiFailure, FieldError, ReviewItem, ReviewListData, Sale } from '~/types/api'
import type { ReviewDraft } from '~/components/admin/AdminReviewItem.vue'

definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: '待審清單' })

const route = useRoute()
const site = useSiteState()
const session = useAdminSession()
const { call, countPending } = useAdminApi()
const { data: platforms } = useAdminGet<AdminPlatformsData>('/admin/platforms')
const platformName = (id: string) => platforms.value?.items.find((p) => p.id === id)?.name ?? id

// ---------- filters, kept in the address ----------
const STATUSES = ['pending', 'approved', 'dismissed'] as const
const one = <T extends string>(name: string, allowed: readonly T[]): T | '' => allowed.find((a) => a === route.query[name]) ?? ''
const filters = computed(() => ({
  status: one('status', STATUSES) || 'pending',
  verdict: one('verdict', ['needs_review', 'rejected']),
  isDemo: one('isDemo', ['true', 'false']),
  importId: /^[1-9]\d{0,17}$/.test(String(route.query.importId ?? '')) ? String(route.query.importId) : '',
}))
const listQuery = computed(() => new URLSearchParams(Object.entries(filters.value).filter(([, v]) => v)).toString())
const filterLink = (change: Partial<Record<'status' | 'verdict' | 'isDemo' | 'importId', string>>) => {
  const next = { ...filters.value, ...change }
  return { path: '/admin/reviews', query: Object.fromEntries(Object.entries(next).filter(([k, v]) => v && !(k === 'status' && v === 'pending'))) }
}
const setFilter = (name: 'verdict' | 'isDemo', event: Event) => navigateTo(filterLink({ [name]: (event.target as HTMLSelectElement).value }), { replace: true })

// ---------- the queue ----------
const items = ref<ReviewItem[]>([])
const total = ref(0)
const cursor = ref<string | null>(null)
const loading = ref(true)
const loaded = ref(false)
const error = shallowRef<ApiFailure | null>(null)
const selectedId = ref<string | null>(null)
const selected = computed(() => items.value.find((i) => i.id === selectedId.value) ?? null)
const position = computed(() => items.value.findIndex((i) => i.id === selectedId.value))
let latest = 0
// Decided on this page. A list asked for before the decision may still hold them.
const handled = new Set<string>()

const isWide = () => window.matchMedia('(min-width: 900px)').matches

async function load(more = false) {
  const mine = ++latest
  loading.value = true
  const answer = await call<ReviewListData>(`/admin/reviews?${listQuery.value}&limit=50${more ? `&cursor=${cursor.value}` : ''}`)
  if (mine !== latest) return
  loading.value = false
  error.value = answer.ok ? null : answer.error
  if (!answer.ok) return
  const known = new Set(more ? items.value.map((i) => i.id) : [])
  if (filters.value.status === 'pending') handled.forEach((id) => known.add(id))
  items.value = [...(more ? items.value : []), ...answer.data.items.filter((i) => !known.has(i.id))]
  total.value = answer.data.total
  cursor.value = answer.data.nextCursor
  loaded.value = true
  // On a phone the queue comes first; beside it, the first item is open right away.
  if (!more && !selected.value) selectedId.value = isWide() ? items.value[0]?.id ?? null : null
}
watch(listQuery, () => {
  notice.value = null
  selectedId.value = null
  load().then(openWanted)
})
onRelogin(() => {
  if (error.value) load().then(openWanted)
})

// ---------- ?id= opens one item of the list, e.g. from a duplicate found while adding a sale ----------
const wantedId = () => (/^[1-9]\d{0,17}$/.test(String(route.query.id ?? '')) ? String(route.query.id) : null)
let wanted = wantedId()
watch(() => route.query.id, () => {
  wanted = wantedId()
  if (!loading.value) openWanted()
})
async function openWanted() {
  const id = wanted
  const query = listQuery.value
  const has = () => items.value.some((i) => i.id === id)
  if (!id) return
  while (!error.value && !has() && cursor.value && query === listQuery.value) await load(true)
  // A failed or replaced list says nothing about the item: it stays wanted.
  if (error.value || loading.value || query !== listQuery.value || wanted !== id) return
  wanted = null
  if (!has()) {
    notice.value = { kind: 'bad', text: `清單裡找不到待審 #${id}，可能已經處理過，或不符合目前的篩選條件。` }
    return
  }
  await show(id)
  listEl.value?.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' })
}

// ---------- one item ----------
// Drafts outlive a change of item, an expired session and a look at another back-office page.
const drafts = useState<Record<string, ReviewDraft>>('adminReviewDrafts', () => ({}))
const draft = computed<ReviewDraft | null>(() => (selectedId.value ? drafts.value[selectedId.value] ?? null : null))
const busy = ref(false)
// What went wrong belongs to the item that was sent, not to the one on screen when the answer comes.
const failures = ref<Record<string, { errors: FieldError[], problem: string | null }>>({})
const errors = computed(() => failures.value[selectedId.value ?? '']?.errors ?? [])
const problem = computed(() => failures.value[selectedId.value ?? '']?.problem ?? null)
const notice = ref<{ kind: 'ok' | 'bad', text: string, back?: string, sale?: string } | null>(null)
const itemEl = useTemplateRef<{ focus: () => void, focusFailure: () => void }>('itemEl')
const emptyEl = useTemplateRef<HTMLElement>('emptyEl')
const listEl = useTemplateRef<HTMLElement>('listEl')

// The one tab stop of the list. It follows the selection, and on a phone the arrow keys alone.
const focusId = ref<string | null>(null)
const tabStop = computed(() =>
  [focusId.value, selectedId.value].find((id) => items.value.some((i) => i.id === id)) ?? items.value[0]?.id ?? null)

watch(selectedId, (id) => {
  if (!id) return
  focusId.value = id
  drafts.value[id] ??= { extra: [], cardId: null, grade: null, note: '' }
}, { flush: 'sync' })
for (const field of ['cardId', 'grade'] as const) {
  watch(() => [selectedId.value, draft.value?.[field]] as const, ([id, value], [wasId, was]) => {
    const failure = id && id === wasId && value !== was ? failures.value[id] : null
    if (failure) failure.errors = failure.errors.filter((e) => e.field !== field)
  })
}
onRelogin(() => {
  for (const failure of Object.values(failures.value)) {
    if (failure.problem === EXPIRED_TEXT) failure.problem = RELOGGED_TEXT
  }
  if (notice.value) notice.value.text = notice.value.text.replace(EXPIRED_TEXT, RELOGGED_TEXT)
})

async function show(id: string | null) {
  selectedId.value = id
  await nextTick()
  if (id) itemEl.value?.focus()
  else emptyEl.value?.focus()
}
const focusOption = (id: string | null) => listEl.value?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus()

/** Takes a handled item out of the queue. Opens the one after it, unless the user has already moved on. */
async function next(id: string) {
  handled.add(id)
  const at = filters.value.status === 'pending' ? items.value.findIndex((i) => i.id === id) : -1
  if (at >= 0) {
    items.value = items.value.filter((i) => i.id !== id)
    total.value = Math.max(0, total.value - 1)
    if (!items.value[at] && cursor.value) await load(true)
    if (selectedId.value === id) await show((items.value[at] ?? items.value[0])?.id ?? null)
    else {
      await nextTick()
      // The handled option may have held the focus.
      if (document.activeElement === document.body) focusOption(tabStop.value)
    }
  }
  const { [id]: _, ...rest } = drafts.value
  drafts.value = rest
  delete failures.value[id]
  if (cursor.value && items.value.length < 10 && !loading.value) load(true)
  countPending()
}

async function decide(action: 'approve' | 'dismiss') {
  const item = selected.value
  if (!item || !draft.value || busy.value) return
  const { cardId, grade, note } = draft.value
  delete failures.value[item.id]
  notice.value = null
  if (action === 'approve' && (!cardId || !grade)) {
    const missing: FieldError[] = []
    if (!cardId) missing.push({ field: 'cardId', code: 'MISSING_VALUE', value: null })
    if (!grade) missing.push({ field: 'grade', code: 'MISSING_VALUE', value: null })
    failures.value[item.id] = { errors: missing, problem: null }
    await nextTick()
    itemEl.value?.focusFailure()
    return
  }
  busy.value = true
  const body = action === 'approve' ? { cardId, grade, note: note.trim() || null } : { note: note.trim() || null }
  const answer = await call<Sale | ReviewItem>(`/admin/reviews/${item.id}/${action}`, { method: 'POST', body })
  busy.value = false
  if (answer.ok) {
    notice.value = { kind: 'ok', text: action === 'approve' ? `待審 #${item.id} 已核准。` : `待審 #${item.id} 已略過，紀錄還在「已略過」。`, sale: action === 'approve' ? answer.data.id : undefined }
    await next(item.id)
    return
  }
  const { code, status, details } = answer.error
  if (code === 'ALREADY_RESOLVED' || status === 404) {
    notice.value = { kind: 'bad', text: `待審 #${item.id} 已經處理過了，可能是在另一個分頁。你剛才的決定沒有寫入。` }
    await next(item.id)
    return
  }
  let fields: FieldError[] = []
  let text: string | null = null
  let sale: string | undefined
  if (code === 'DUPLICATE_LISTING') {
    sale = (details[0] as { saleId?: string | null } | undefined)?.saleId ?? undefined
    text = `沒有收錄：這個商品編號已經有成交${sale ? ` #${sale}` : ''}，同一筆不能計入兩次。確認是同一筆的話，按「略過」。`
  }
  else if (code === 'VALIDATION_FAILED') {
    fields = details as FieldError[]
    // A field this form does not have would otherwise fail without a word.
    if (!fields.some((e) => ['cardId', 'grade', 'note'].includes(e.field))) text = failureText(answer.error)
  }
  else text = failureText(answer.error)
  failures.value[item.id] = { errors: fields, problem: text }
  await nextTick()
  if (selectedId.value === item.id) itemEl.value?.focusFailure()
  else {
    const why = text ?? fields.map((e) => fieldErrorText(e)).join('、')
    notice.value = { kind: 'bad', text: `待審 #${item.id} 沒有${action === 'approve' ? '核准' : '略過'}。${why}`, back: item.id, sale }
    if (document.activeElement === document.body) focusOption(tabStop.value)
  }
}

// The queue is one tab stop. Beside the content the arrow keys also open each item; on a phone they
// only move, and Enter opens.
async function onListKey(event: KeyboardEvent) {
  const last = items.value.length - 1
  const from = items.value.findIndex((i) => i.id === tabStop.value)
  const at = { ArrowDown: Math.min(from + 1, last), ArrowUp: Math.max(from - 1, 0), Home: 0, End: last }[event.key]
  if (at === undefined) {
    if (event.key === 'Enter' && selected.value) {
      event.preventDefault()
      itemEl.value?.focus()
    }
    return
  }
  event.preventDefault()
  const id = items.value[at]?.id ?? null
  focusId.value = id
  if (isWide()) selectedId.value = id
  await nextTick()
  focusOption(id)
}
function onListClick(id: string) {
  if (isWide()) selectedId.value = id
  else show(id)
}
async function backToList() {
  const id = selectedId.value
  selectedId.value = null
  await nextTick()
  focusOption(id)
}

load().then(openWanted)
</script>

<template>
  <div class="ad-rev" :class="{ one: selected }">
    <div class="ad-hd">
      <h1>待審清單</h1>
      <nav class="ad-tabs" aria-label="處理狀態">
        <NuxtLink v-for="s in STATUSES" :key="s" :to="filterLink({ status: s })" :aria-current="filters.status === s ? 'page' : undefined">{{ REVIEW_STATUS_TEXT[s] }}</NuxtLink>
      </nav>
      <div class="ad-fil">
        <span class="sel">
          <select aria-label="判定" :value="filters.verdict" @change="setFilter('verdict', $event)">
            <option value="">全部判定</option><option value="needs_review">需要確認</option><option value="rejected">建議略過</option>
          </select><AppIcon name="down" />
        </span>
        <span class="sel">
          <select aria-label="資料種類" :value="filters.isDemo" @change="setFilter('isDemo', $event)">
            <option value="">示範與真實</option><option value="true">只看示範</option><option value="false">只看真實</option>
          </select><AppIcon name="down" />
        </span>
        <NuxtLink v-if="filters.importId" class="chip" :to="filterLink({ importId: '' })">匯入 #{{ filters.importId }}<AppIcon name="close" small /><span class="vh">移除這個條件</span></NuxtLink>
      </div>
    </div>

    <div class="ad-live" role="status">
      <p v-if="notice" class="ad-box" :class="notice.kind"><AppIcon :name="notice.kind === 'ok' ? 'check' : 'warn'" /><span>{{ notice.text }}<template v-if="!notice.back && filters.status === 'pending' && total">還有 {{ total }} 筆。</template><NuxtLink v-if="notice.sale" class="lnk ad-tap ad-go" :to="`/admin/sales/${notice.sale}`">看成交 #{{ notice.sale }}</NuxtLink></span><button v-if="notice.back && items.some((i) => i.id === notice?.back)" type="button" class="btn" @click="show(notice.back)">回到那一筆</button></p>
    </div>
    <AdminFailure v-if="error" what="待審清單" :error="error" @retry="load()" />
    <LoadingRows v-if="loading && !loaded" />

    <div v-if="loaded && !items.length && !loading" class="state">
      <p ref="emptyEl" class="msg" tabindex="-1">{{ filters.status === 'pending' ? '沒有要審的了' : `沒有${REVIEW_STATUS_TEXT[filters.status]}的項目` }}</p>
      <p v-if="filters.verdict || filters.isDemo || filters.importId">這是目前篩選條件的結果，拿掉條件可能還有。</p>
      <p v-else-if="filters.status === 'pending'">匯入 CSV 或貼上成交時判斷不出來的會出現在這裡。</p>
      <NuxtLink v-if="filters.verdict || filters.isDemo || filters.importId" class="btn" :to="filterLink({ verdict: '', isDemo: '', importId: '' })">拿掉篩選條件</NuxtLink>
      <NuxtLink v-else class="btn" to="/admin/paste">貼上成交</NuxtLink>
    </div>

    <div v-else-if="items.length" class="ad-work" :class="{ dim: loading && !busy && position < 0 }">
      <section class="ad-queue">
        <p class="sub ad-count">共 {{ total }} 筆，舊的在前</p>
        <ul ref="listEl" role="listbox" aria-label="待審項目" @keydown="onListKey">
          <li
            v-for="item in items"
            :key="item.id"
            :data-id="item.id"
            role="option"
            :aria-selected="item.id === selectedId"
            :tabindex="item.id === tabStop ? 0 : -1"
            @focus="focusId = item.id"
            @click="onListClick(item.id)"
            @keydown.enter="isWide() || (show(item.id), $event.stopPropagation())"
          >
            <span class="ti" lang="ja">{{ item.title || item.listingId }}</span>
            <span class="meta">
              <b class="nw">{{ formatYen(item.priceJpy) }}</b><span class="nw">{{ formatSoldOn(item.soldOn, item.soldOnApprox, site.today) }}</span>
              <span class="nw">{{ VERDICT_TEXT[item.verdict] }}</span><AdminDatasetTag :is-demo="item.isDemo" />
            </span>
          </li>
        </ul>
        <button v-if="cursor" type="button" class="btn ad-more" :disabled="loading" @click="load(true)">再載入一些</button>
      </section>

      <div v-if="selected && draft" class="ad-detail">
        <div class="ad-step">
          <button type="button" class="btn ad-back" @click="backToList"><AppIcon name="left" small />清單</button>
          <span class="sub">第 {{ position + 1 }} / {{ total }} 筆</span>
          <button type="button" class="tb icon" aria-label="上一筆" :disabled="position <= 0" @click="show(items[position - 1]!.id)"><AppIcon name="left" /></button>
          <button type="button" class="tb icon" aria-label="下一筆" :disabled="position >= items.length - 1" @click="show(items[position + 1]!.id)"><AppIcon name="right" /></button>
        </div>
        <AdminReviewItem
          ref="itemEl"
          :key="selected.id"
          :draft="draft"
          :item="selected"
          :platform="platformName(selected.platformId)"
          :today="site.today"
          :busy="busy"
          :errors="errors"
          :problem="problem"
          @approve="decide('approve')"
          @dismiss="decide('dismiss')"
        />
      </div>
    </div>
  </div>
</template>
