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
  load()
})
watch(() => session.value.expired, (expired) => {
  if (!expired && error.value) load()
})

// ---------- one item ----------
// Drafts outlive a change of item, an expired session and a look at another back-office page.
const drafts = useState<Record<string, ReviewDraft>>('adminReviewDrafts', () => ({}))
const draft = computed<ReviewDraft | null>(() => (selectedId.value ? drafts.value[selectedId.value] ?? null : null))
const busy = ref(false)
const errors = ref<FieldError[]>([])
const problem = ref<string | null>(null)
const notice = ref<{ kind: 'ok' | 'bad', text: string } | null>(null)
const itemEl = useTemplateRef<{ focus: () => void }>('itemEl')
const emptyEl = useTemplateRef<HTMLElement>('emptyEl')
const listEl = useTemplateRef<HTMLElement>('listEl')

watch(selectedId, (id) => {
  if (id) drafts.value[id] ??= { extra: [], cardId: null, grade: null, note: '' }
  errors.value = []
  problem.value = null
}, { flush: 'sync' })
watch(() => draft.value?.cardId, () => (errors.value = errors.value.filter((e) => e.field !== 'cardId')))
watch(() => draft.value?.grade, () => (errors.value = errors.value.filter((e) => e.field !== 'grade')))

async function show(id: string | null) {
  selectedId.value = id
  await nextTick()
  if (id) itemEl.value?.focus()
  else emptyEl.value?.focus()
}
/** Takes a handled item out of the queue and opens the one after it. */
async function next(id: string) {
  const at = items.value.findIndex((i) => i.id === id)
  items.value = items.value.filter((i) => i.id !== id)
  total.value = Math.max(0, total.value - 1)
  if (!items.value[at] && cursor.value) await load(true)
  await show((items.value[at] ?? items.value[0])?.id ?? null)
  const { [id]: _, ...rest } = drafts.value
  drafts.value = rest
  if (cursor.value && items.value.length < 10 && !loading.value) load(true)
  countPending()
}

async function decide(action: 'approve' | 'dismiss') {
  const item = selected.value
  if (!item || !draft.value || busy.value) return
  const { cardId, grade, note } = draft.value
  errors.value = []
  problem.value = null
  notice.value = null
  if (action === 'approve' && (!cardId || !grade)) {
    if (!cardId) errors.value.push({ field: 'cardId', code: 'MISSING_VALUE', value: null })
    if (!grade) errors.value.push({ field: 'grade', code: 'MISSING_VALUE', value: null })
    const group = document.querySelector(cardId ? '[aria-labelledby="f-r-grade-label"]' : '[aria-labelledby="f-r-card-label"]')
    group?.querySelector<HTMLElement>('input')?.focus()
    return
  }
  busy.value = true
  const body = action === 'approve' ? { cardId, grade, note: note.trim() || null } : { note: note.trim() || null }
  const answer = await call<Sale | ReviewItem>(`/admin/reviews/${item.id}/${action}`, { method: 'POST', body })
  busy.value = false
  if (answer.ok) {
    notice.value = { kind: 'ok', text: action === 'approve' ? `待審 #${item.id} 已核准，成交 #${answer.data.id}。` : `待審 #${item.id} 已略過，紀錄還在「已略過」。` }
    await next(item.id)
    return
  }
  const { code, status, details } = answer.error
  if (code === 'ALREADY_RESOLVED' || status === 404) {
    notice.value = { kind: 'bad', text: `待審 #${item.id} 已經處理過了，可能是在另一個分頁。你剛才的決定沒有寫入。` }
    await next(item.id)
  }
  else if (code === 'DUPLICATE_LISTING') {
    const saleId = (details[0] as { saleId?: string | null } | undefined)?.saleId
    problem.value = `沒有收錄：這個商品編號已經有成交${saleId ? ` #${saleId}` : ''}，同一筆不能計入兩次。確認是同一筆的話，按「略過」。`
  }
  else if (code === 'VALIDATION_FAILED') errors.value = details as FieldError[]
  else problem.value = failureText(answer.error)
}

// The queue is one tab stop: arrow keys move through it and open each item beside it.
async function onListKey(event: KeyboardEvent) {
  const last = items.value.length - 1
  const at = { ArrowDown: Math.min(position.value + 1, last), ArrowUp: Math.max(position.value - 1, 0), Home: 0, End: last }[event.key]
  if (at === undefined) {
    if (event.key === 'Enter' && selected.value) {
      event.preventDefault()
      itemEl.value?.focus()
    }
    return
  }
  event.preventDefault()
  if (!isWide()) return
  selectedId.value = items.value[at]?.id ?? null
  await nextTick()
  listEl.value?.querySelector<HTMLElement>('[aria-selected=true]')?.focus()
}
function onListClick(id: string) {
  if (isWide()) selectedId.value = id
  else show(id)
}
async function backToList() {
  const id = selectedId.value
  selectedId.value = null
  await nextTick()
  listEl.value?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus()
}

load()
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
      <p v-if="notice" class="ad-box" :class="notice.kind"><AppIcon :name="notice.kind === 'ok' ? 'check' : 'warn'" /><span>{{ notice.text }}<template v-if="filters.status === 'pending' && total">還有 {{ total }} 筆。</template></span></p>
    </div>
    <AdminFailure v-if="error" what="待審清單" :error="error" @retry="load()" />
    <LoadingRows v-if="loading && !loaded" />

    <div v-if="loaded && !items.length && !loading" class="state">
      <p ref="emptyEl" class="msg" tabindex="-1">{{ filters.status === 'pending' ? '沒有要審的了' : `沒有${REVIEW_STATUS_TEXT[filters.status]}的項目` }}</p>
      <p v-if="filters.verdict || filters.isDemo || filters.importId">這是目前篩選條件的結果，拿掉條件可能還有。</p>
      <p v-else-if="filters.status === 'pending'">匯入 CSV 時判斷不出來的成交會出現在這裡。</p>
      <NuxtLink v-if="filters.verdict || filters.isDemo || filters.importId" class="btn" :to="filterLink({ verdict: '', isDemo: '', importId: '' })">拿掉篩選條件</NuxtLink>
      <NuxtLink v-else class="btn" to="/admin/imports">匯入 CSV</NuxtLink>
    </div>

    <div v-else-if="items.length" class="ad-work" :class="{ dim: loading && !busy && position < 0 }">
      <section class="ad-queue">
        <p class="sub ad-count">共 {{ total }} 筆，舊的在前</p>
        <ul ref="listEl" role="listbox" aria-label="待審項目" @keydown="onListKey">
          <li
            v-for="(item, i) in items"
            :key="item.id"
            :data-id="item.id"
            role="option"
            :aria-selected="item.id === selectedId"
            :tabindex="item.id === selectedId || (position < 0 && i === 0) ? 0 : -1"
            @click="onListClick(item.id)"
            @keydown.enter="isWide() || (show(item.id), $event.stopPropagation())"
          >
            <span class="ti" lang="ja">{{ item.title || item.listingId }}</span>
            <span class="meta">
              <b class="nw">{{ formatYen(item.priceJpy) }}</b><span class="nw">{{ formatDate(item.soldOn, site.today) }}</span>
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
