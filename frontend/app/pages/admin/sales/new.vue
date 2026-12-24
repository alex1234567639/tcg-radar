<script setup lang="ts">
import type { AdminPlatformsData, CardSummary, FieldError, Sale } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: '手動新增成交' })

interface Draft extends SaleForm { card: CardSummary | null }
interface Saved { sale: Sale, card: CardSummary, listingId: string }
const emptyDraft = (keep: Partial<Draft> = {}): Draft => ({
  card: null, cardId: null, grade: null, soldOn: '', price: '', platformId: '', listingId: '', url: '', title: '', isDemo: null, ...keep,
})

const { call } = useAdminApi()
const site = useSiteState()
const { data: platforms, error: platformsError, refresh } = useAdminGet<AdminPlatformsData>('/admin/platforms')
const active = computed(() => (platforms.value?.items ?? []).filter((p) => p.isActive))

// Kept outside the page, so a look at another back-office page does not throw the entry away.
const form = useState<Draft>('adminSaleDraft', () => emptyDraft())
const saved = useState<Saved[]>('adminSaleSaved', () => [])

const errors = ref<FieldError[]>([])
const notice = ref<{ kind: 'ok' | 'bad', text: string, review?: string } | null>(null)
const messageEl = useTemplateRef<HTMLElement>('messageEl')
onRelogin(() => {
  if (notice.value?.text === EXPIRED_TEXT) notice.value.text = RELOGGED_TEXT
})
// The count follows the fields as they are corrected.
const toFix = ref(false)
const message = computed(() => toFix.value && errors.value.length
  ? { kind: 'bad' as const, text: `還沒有新增，有 ${errors.value.length} 欄要修正。` }
  : notice.value)
const duplicateOf = ref<string | null>(null)
const busy = ref(false)
const formEl = useTemplateRef<HTMLFormElement>('formEl')

const errorOf = (field: string) => {
  const found = errors.value.find((e) => e.field === field)
  return found ? fieldErrorText(found) : null
}
const clear = (field: string) => {
  errors.value = errors.value.filter((e) => e.field !== field)
}
// An error goes away as soon as its field is touched.
const FIELDS = { cardId: 'cardId', grade: 'grade', soldOn: 'soldOn', price: 'priceJpy', platformId: 'platformId', listingId: 'listingId', url: 'url', title: 'title', isDemo: 'isDemo' } as const
for (const [key, field] of Object.entries(FIELDS)) {
  watch(() => form.value[key as keyof typeof FIELDS], () => clear(field))
}
watch(() => form.value.platformId, () => clear('listingId'))

const price = computed(() => readPrice(form.value.price))

async function choose(card: CardSummary | null) {
  form.value.card = card
  form.value.cardId = card?.id ?? null
  await nextTick()
  document.getElementById(card ? 'f-grade' : 'f-cardId')?.focus()
}

async function fail(list: FieldError[]) {
  errors.value = list
  toFix.value = true
  await nextTick()
  const first = formEl.value?.querySelector<HTMLElement>('.ad-f.bad')
  const control = first?.querySelector<HTMLElement>('input, select, button')
  ;(control ?? messageEl.value)?.focus()
}

async function submit() {
  if (busy.value) return
  notice.value = null
  toFix.value = false
  duplicateOf.value = null
  const { errors: found, body } = checkSale(form.value, site.value.today)
  if (!body) return fail(found)

  busy.value = true
  const card = form.value.card!
  const answer = await call<Sale>('/admin/sales', { method: 'POST', body: { ...body } })
  busy.value = false
  if (answer.ok) {
    saved.value.unshift({ sale: answer.data, card, listingId: body.listingId })
    form.value = emptyDraft({ soldOn: form.value.soldOn, platformId: form.value.platformId })
    await nextTick()
    errors.value = []
    notice.value = { kind: 'ok', text: `已新增成交 #${answer.data.id}。平台與日期留著，可以接著輸入下一筆。` }
    document.getElementById('f-cardId')?.focus()
    return
  }
  const { error } = answer
  if (error.code === 'VALIDATION_FAILED') return fail(error.details as FieldError[])
  if (error.code === 'DUPLICATE_LISTING') {
    const [detail] = error.details as (FieldError & { saleId?: string | null, reviewId?: string | null })[]
    if (detail?.reviewId) {
      errors.value = [{ field: 'listingId', code: 'PENDING_REVIEW', value: body.listingId }]
      notice.value = {
        kind: 'bad',
        text: `沒有新增：${platformName(body.platformId)} 的商品編號 ${body.listingId} 正在待審。請在那一筆核准或略過，同一筆不能計入兩次。`,
        review: detail.reviewId,
      }
      await nextTick()
      // The message holds the link; on a phone it is far above the field.
      messageEl.value?.focus()
      return
    }
    duplicateOf.value = detail?.saleId ?? null
    errors.value = [{ field: 'listingId', code: 'DUPLICATE_LISTING', value: body.listingId }]
    notice.value = {
      kind: 'bad',
      text: `沒有新增：${platformName(body.platformId)} 的商品編號 ${body.listingId} 已經有成交${detail?.saleId ? ` #${detail.saleId}` : ''}。同一個商品編號只能有一筆。`,
    }
    await nextTick()
    document.getElementById('f-listingId')?.focus()
    return
  }
  notice.value = { kind: 'bad', text: failureText(error) }
  await nextTick()
  messageEl.value?.focus()
}
const platformName = (id: string) => platforms.value?.items.find((p) => p.id === id)?.name ?? id
</script>

<template>
  <div>
    <h1>手動新增成交</h1>
    <div class="ad-split">
      <form ref="formEl" novalidate @submit.prevent="submit">
        <div class="ad-live" role="status">
          <p v-if="message" ref="messageEl" class="ad-box" :class="message.kind" tabindex="-1"><AppIcon :name="message.kind === 'ok' ? 'check' : 'warn'" /><span>{{ message.text }}<NuxtLink v-if="'review' in message && message.review" class="lnk ad-tap ad-go" :to="`/admin/reviews?id=${message.review}`">看待審 #{{ message.review }}</NuxtLink></span></p>
        </div>
        <AdminFailure v-if="platformsError" what="平台清單" :error="platformsError" @retry="refresh()" />

        <AdminField v-if="form.card" label="卡片" name="cardId" group :error="errorOf('cardId')">
          <div class="ad-chosen">
            <AdminCard :card="form.card" />
            <button type="button" class="btn" @click="choose(null)">換一張</button>
          </div>
        </AdminField>
        <AdminField v-else v-slot="f" label="卡片" name="cardId" :error="errorOf('cardId')">
          <AdminCardPicker :id="f.id" :describedby="f.describedby" :invalid="f.invalid" @pick="choose" />
        </AdminField>

        <AdminField v-slot="f" label="公司與分數" name="grade" group :error="errorOf('grade')">
          <AdminGradePicker :id="f.id" v-model="form.grade" name="grade" />
        </AdminField>

        <AdminField v-slot="f" label="成交日" name="soldOn" :error="errorOf('soldOn')">
          <input :id="f.id" v-model="form.soldOn" class="ad-i date" type="date" min="1999-01-01" :max="site.today ?? undefined" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
        </AdminField>

        <AdminField v-slot="f" label="價格" name="priceJpy" :error="errorOf('priceJpy')">
          <span class="ad-price">
            <input :id="f.id" v-model="form.price" class="ad-i" type="text" inputmode="numeric" autocomplete="off" placeholder="198000" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
            <output :for="f.id" :class="price ? 'yen' : 'sub'">{{ price ? formatYen(price) : '日圓' }}</output>
          </span>
        </AdminField>

        <AdminField v-slot="f" label="平台" name="platformId" :error="errorOf('platformId')">
          <span class="sel">
            <select :id="f.id" v-model="form.platformId" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
              <option value="" disabled>選擇平台</option>
              <option v-for="p in active" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
            <AppIcon name="down" />
          </span>
        </AdminField>

        <AdminField v-slot="f" label="商品編號" name="listingId" :error="errorOf('listingId')">
          <input :id="f.id" v-model="form.listingId" class="ad-i" type="text" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="200" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
        </AdminField>

        <AdminField v-slot="f" label="網址" name="url" :error="errorOf('url')">
          <input :id="f.id" v-model="form.url" class="ad-i" type="url" autocomplete="off" spellcheck="false" maxlength="2000" placeholder="https://" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
        </AdminField>

        <AdminField v-slot="f" label="原標題" name="title" optional :error="errorOf('title')">
          <input :id="f.id" v-model="form.title" class="ad-i" type="text" autocomplete="off" maxlength="1000" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
        </AdminField>

        <AdminField v-slot="f" label="資料種類" name="isDemo" group :error="errorOf('isDemo')">
          <AdminDatasetPicker :id="f.id" v-model="form.isDemo" name="isDemo" />
        </AdminField>

        <div class="ad-acts">
          <button type="submit" class="btn pri" :disabled="busy">{{ busy ? '新增中…' : '新增成交' }}</button>
          <span class="sub">在任何文字欄按 Enter 也會送出</span>
        </div>
      </form>

      <section class="ad-side">
        <h2 class="ad-h2">這次已新增 <span class="sub">{{ saved.length }} 筆</span></h2>
        <p v-if="!saved.length" class="sub ad-none">新增後會列在這裡，方便核對。</p>
        <ul v-else>
          <li v-for="s in saved" :key="s.sale.id" class="ad-saved" :class="{ hit: s.sale.id === duplicateOf }">
            <AdminCard :card="s.card" />
            <p><b class="yen">{{ formatYen(s.sale.priceJpy) }}</b> <b>{{ formatGradeLabel(s.sale.grade) }}</b> <AdminDatasetTag :is-demo="s.sale.isDemo" /></p>
            <p class="sub">{{ formatDate(s.sale.soldOn, site.today) }}　{{ s.sale.platform.name }}　<span class="ad-brk">{{ s.listingId }}</span>　成交 #{{ s.sale.id }}</p>
          </li>
        </ul>
      </section>
    </div>
  </div>
</template>
