<script setup lang="ts">
import type { AdminPlatformsData, AdminSale, FieldError } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
const route = useRoute()
const id = String(route.params.id)
useHead({ title: `修改成交 #${id}` })
const back = useSaleListAddress()
const site = useSiteState()
const { call } = useAdminApi()
const path = `/admin/sales/${encodeURIComponent(id)}`
const { data: read, error, pending, refresh } = useAdminGet<AdminSale>(path)
const { data: platforms, error: platformsError, refresh: refreshPlatforms } = useAdminGet<AdminPlatformsData>('/admin/platforms')

/** The sale the draft was made from. */
const sale = shallowRef<AdminSale | null>(null)
const draft = ref<SaleDraft | null>(null)
// Changes not saved yet are kept while looking at another back-office page. A reload drops them.
const kept = useState<{ base: AdminSale, draft: SaleDraft } | null>('adminSaleEdit', () => null)
if (kept.value?.base.id === id) {
  sale.value = kept.value.base
  draft.value = kept.value.draft
}
kept.value = null
onBeforeUnmount(() => {
  if (sale.value && draft.value && !gone && changed.value.length) kept.value = { base: sale.value, draft: draft.value }
})
let gone = false
watch(read, (now) => {
  if (!now || now.version === sale.value?.version) return
  if (sale.value) return adopt(now)
  sale.value = now
  draft.value = saleToDraft(now)
})

// A platform that was switched off stays for the sale that is on it.
const choices = computed(() => (platforms.value?.items ?? []).filter((p) => p.isActive || p.id === sale.value?.platform.id))
const changed = computed(() => (draft.value && sale.value ? changedSaleFields(draft.value, sale.value) : []))
const names = (keys: readonly SaleField[]) => keys.map((key) => SALE_LABELS[key]).join('、')

// ---------- messages ----------
const notice = ref<{ kind: 'ok' | 'bad' | 'warn', text: string, to?: { label: string, path: string } } | null>(null)
const errors = ref<FieldError[]>([])
const toFix = ref(false)
const message = computed(() => toFix.value && errors.value.length
  ? { kind: 'bad' as const, text: `還沒有儲存，有 ${errors.value.length} 欄要修正。` }
  : notice.value)
const messageEl = useTemplateRef<HTMLElement>('messageEl')
const formEl = useTemplateRef<HTMLFormElement>('formEl')
onRelogin(() => {
  if (notice.value?.text === EXPIRED_TEXT) notice.value.text = RELOGGED_TEXT
})
async function tell(next: NonNullable<typeof notice.value>) {
  notice.value = next
  await nextTick()
  messageEl.value?.focus()
}
const errorOf = (field: string) => {
  const found = errors.value.find((e) => e.field === field)
  return found ? fieldErrorText(found) : null
}
// An error goes away as soon as its field is touched.
const API_FIELD: Record<SaleField, string> = {
  cardId: 'cardId', grade: 'grade', soldOn: 'soldOn', soldOnApprox: 'soldOnApprox', price: 'priceJpy', platformId: 'platformId',
  listingId: 'listingId', url: 'url', title: 'title', linkStatus: 'linkStatus',
}
for (const key of Object.keys(API_FIELD) as SaleField[]) {
  watch(() => draft.value?.[key], () => {
    errors.value = errors.value.filter((e) => e.field !== API_FIELD[key] && !(key === 'platformId' && e.field === 'listingId'))
  })
}
watch(() => changed.value.length, (n) => {
  if (n && notice.value?.kind === 'ok') notice.value = null
})
async function fail(list: FieldError[]) {
  errors.value = list
  toFix.value = true
  await nextTick()
  const control = formEl.value?.querySelector<HTMLElement>('.ad-f.bad')?.querySelector<HTMLElement>('input, select, button')
  ;(control ?? messageEl.value)?.focus()
}

/** Takes a newer reading of the sale without undoing what was changed here. */
function adopt(now: AdminSale) {
  const merged = mergeSale(draft.value!, sale.value!, now)
  sale.value = now
  draft.value = merged.draft
  const clash = merged.conflicts.map((key) => `${SALE_LABELS[key]}（目前是 ${saleValueText(now, key)}）`).join('、')
  tell({ kind: 'warn', text: `這筆成交在你打開之後被改過，還沒有寫入。你沒改的欄位已換成目前的內容，你改過的保留。${clash ? `兩邊都改了：${clash}。` : ''}看過再按一次。` })
}

const busy = ref(false)
async function submit() {
  if (busy.value || !draft.value || !sale.value || !changed.value.length) return
  notice.value = null
  toFix.value = false
  const { errors: found, body } = checkSaleEdit(draft.value, sale.value.version, site.value.today)
  if (!body) return fail(found)
  busy.value = true
  const answer = await call<AdminSale>(path, { method: 'PUT', body: { ...body } })
  busy.value = false
  if (answer.ok) {
    const what = names(changed.value)
    sale.value = answer.data
    draft.value = saleToDraft(answer.data)
    await nextTick()
    return tell({ kind: 'ok', text: `已儲存：${what}。` })
  }
  const { error: failure } = answer
  if (failure.code === 'VALIDATION_FAILED') return fail(failure.details as FieldError[])
  if (failure.code === 'SALE_CHANGED') return adopt((failure.details[0] as { sale: AdminSale }).sale)
  if (failure.code === 'SALE_NOT_FOUND') return tell({ kind: 'bad', text: '這筆成交已經被刪除，沒有儲存。' })
  if (failure.code === 'DUPLICATE_LISTING') {
    const { saleId, reviewId } = (failure.details[0] ?? {}) as { saleId?: string | null, reviewId?: string | null }
    errors.value = [{ field: 'listingId', code: reviewId ? 'PENDING_REVIEW' : 'DUPLICATE_LISTING', value: body.listingId }]
    return tell({
      kind: 'bad',
      text: `沒有儲存：這個平台的商品編號 ${body.listingId} ${reviewId ? '正在待審' : '已經有另一筆成交'}，同一個商品編號只能有一筆。`,
      to: reviewId ? { label: `看待審 #${reviewId}`, path: `/admin/reviews?id=${reviewId}` } : saleId ? { label: `看成交 #${saleId}`, path: `/admin/sales/${saleId}` } : undefined,
    })
  }
  return tell({ kind: 'bad', text: failureText(failure) })
}
function restore() {
  draft.value = saleToDraft(sale.value!)
  errors.value = []
  notice.value = null
  moveFocus(messageEl.value ?? document.getElementById('sale-title'))
}

// ---------- deleting ----------
const flash = useSaleFlash()
const confirmEl = useTemplateRef<{ ask: () => Promise<boolean> }>('confirmEl')
async function remove() {
  if (busy.value || !sale.value || !await confirmEl.value!.ask()) return
  busy.value = true
  const answer = await call(`${path}?version=${sale.value.version}`, { method: 'DELETE' })
  busy.value = false
  if (answer.ok || answer.error.code === 'SALE_NOT_FOUND') {
    gone = true
    flash.value = answer.ok ? `已刪除成交 #${id}。` : `成交 #${id} 先前已經被刪除了。`
    return navigateTo(back.value, { replace: true })
  }
  if (answer.error.code === 'SALE_CHANGED') return adopt((answer.error.details[0] as { sale: AdminSale }).sale)
  return tell({ kind: 'bad', text: failureText(answer.error) })
}
const link = computed(() => (sale.value ? safeUrl(sale.value.url) : null))
</script>

<template>
  <div>
    <p><NuxtLink class="crumb" :to="back"><AppIcon name="left" small />成交紀錄</NuxtLink></p>
    <template v-if="sale && draft">
      <h1 id="sale-title" tabindex="-1">修改成交 #{{ sale.id }}</h1>
      <p class="ad-by sub"><AdminDatasetTag :is-demo="sale.isDemo" /><span class="nw">{{ formatTokyoTime(sale.createdAt, site.today) }} 收錄</span><NuxtLink v-if="sale.importId" class="lnk ad-tap" :to="`/admin/imports/${sale.importId}`">看匯入紀錄</NuxtLink></p>
      <div class="ad-split">
        <form ref="formEl" novalidate @submit.prevent="submit">
          <div class="ad-live" role="status">
            <p v-if="message" ref="messageEl" class="ad-box" :class="message.kind" tabindex="-1"><AppIcon :name="message.kind === 'ok' ? 'check' : 'warn'" /><span>{{ message.text }}<NuxtLink v-if="'to' in message && message.to" class="lnk ad-tap ad-go" :to="message.to.path">{{ message.to.label }}</NuxtLink></span></p>
          </div>
          <AdminFailure v-if="platformsError" what="平台清單" :error="platformsError" @retry="refreshPlatforms()" />
          <AdminSaleFields :form="draft" :error-of="errorOf" :platforms="choices">
            <template #date>
              <label class="ad-check"><input v-model="draft.soldOnApprox" type="checkbox"><span>只知道大概日期，網站上會寫「約」</span></label>
            </template>
            <template #link>
              <p v-if="link"><a class="lnk ad-tap" :href="link" target="_blank" rel="noopener noreferrer">打開目前的連結<AppIcon name="external" small /><span class="vh">（新分頁）</span></a></p>
            </template>
          </AdminSaleFields>
          <AdminField v-slot="f" label="連結狀態" name="linkStatus" group :error="errorOf('linkStatus')" hint="標成「已失效」後，成交照樣計入，網站上會寫連結已失效。">
            <div class="ad-three">
              <label v-for="(s, i) in LINK_STATUSES" :key="s" class="ad-r">
                <input :id="i ? undefined : f.id" v-model="draft.linkStatus" type="radio" name="linkStatus" :value="s"><span>{{ LINK_TEXT[s] }}</span>
              </label>
            </div>
          </AdminField>
          <div class="ad-acts">
            <button type="submit" class="btn pri" :disabled="busy || !changed.length">{{ busy ? '處理中…' : '儲存修改' }}</button>
            <button v-if="changed.length" type="button" class="btn" :disabled="busy" @click="restore">還原</button>
            <span class="sub">{{ changed.length ? `改了${names(changed)}，還沒儲存` : '沒有修改' }}</span>
          </div>
        </form>
        <section class="ad-side">
          <h2 class="ad-h2">刪除</h2>
          <p class="ad-none">假卡、多張一起賣，或根本不該收的才刪。只是資料填錯，直接在這裡改就好。</p>
          <button type="button" class="btn" :disabled="busy" @click="remove">刪除這筆成交</button>
        </section>
      </div>
      <AdminConfirm ref="confirmEl" title="刪除這筆成交？" yes="刪除">
        <AdminCard :card="sale.card" />
        <p><b class="yen">{{ formatYen(sale.priceJpy) }}</b> <b>{{ formatGradeLabel(sale.grade) }}</b>　{{ formatSoldOn(sale.soldOn, sale.soldOnApprox, site.today) }}　{{ sale.platform.name }}</p>
        <p>價格統計會馬上少這一筆，不能復原。商品編號會記成「已略過」，之後再貼到這一筆也不會收錄；真的要加回來，用手動新增。</p>
      </AdminConfirm>
    </template>
    <template v-else-if="error?.status === 404">
      <h1>沒有這筆成交</h1>
      <p class="ad-none">可能已經刪除了。</p>
    </template>
    <template v-else>
      <h1>修改成交</h1>
      <LoadingRows v-if="pending" />
    </template>
    <AdminFailure v-if="error && error.status !== 404" what="成交" :error="error" @retry="refresh()" />
  </div>
</template>
