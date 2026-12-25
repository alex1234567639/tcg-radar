<script setup lang="ts">
import type { AdminCard } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
const route = useRoute()
const id = String(route.params.id)
const back = useCardListAddress()
const { call } = useAdminApi()
const { data: card, error, pending, refresh } = useAdminGet<AdminCard>(`/admin/cards/${encodeURIComponent(id)}`)
const name = computed(() => (card.value ? pickName(card.value.names, 'zh-TW') : null))
useHead({ title: () => (name.value ? `編輯 ${name.value.text}` : '編輯卡片') })

// Unsaved changes stay while another back-office page is looked at, with the card they were made from.
interface Edit {
  form: CardForm
  base: AdminCard
  /** Changed both here and elsewhere. */
  conflicts: CardFieldKey[]
  /** The card changed elsewhere under unsaved changes: noticed while reading it, or while saving. */
  merged: 'read' | 'save' | null
}
const drafts = useState<Record<string, Edit>>('adminCardEdits', () => ({}))
const edit = computed(() => drafts.value[id] ?? null)
const draft = computed({
  get: () => edit.value?.form as CardForm,
  set: (form) => (drafts.value[id]!.form = form),
})
const fresh = (now: AdminCard): Edit => ({ form: cardToForm(now), base: now, conflicts: [], merged: null })
const dirty = () => Boolean(edit.value && changedFields(edit.value.form, edit.value.base).length)

/** Takes a newer reading of the card without undoing what has been typed. */
function adopt(now: AdminCard, how: 'read' | 'save') {
  const was = edit.value
  if (was && was.base.version === now.version) was.base = now
  else if (!was || !dirty()) drafts.value[id] = fresh(now)
  else drafts.value[id] = { ...mergeCard(was.form, was.base, now), base: now, merged: how }
}
watch(card, (now) => {
  if (now) adopt(now, 'read')
}, { flush: 'sync', immediate: true })
onBeforeUnmount(() => {
  if (!dirty()) delete drafts.value[id]
})

const mergedEl = useTemplateRef<HTMLElement>('mergedEl')
/** Saving was refused: the card is no longer what the changes were made from. */
async function stale(now: AdminCard) {
  adopt(now, 'save')
  card.value = now
  await nextTick()
  mergedEl.value?.focus()
}
const mergedText = computed(() => {
  const e = edit.value
  if (!e?.merged) return null
  const open = e.conflicts.filter((key) => !sameField(e.form, cardToForm(e.base), key))
  return [
    e.merged === 'save' ? '沒有儲存：這張卡在你打開之後被改過。' : '這張卡在別處改過了。',
    '你沒改的欄位已經換成目前的內容，你改過的保留。',
    open.length ? `兩邊都改了：${open.map((key) => FIELD_LABELS[key]).join('、')}。欄位下方寫了目前的值，請決定要用哪個。` : '',
    dirty() ? '看過沒問題，按「儲存修改」。' : '和目前的內容已經一樣，不用儲存。',
  ].join('')
})

const done = ref(false)
const doneEl = useTemplateRef<HTMLElement>('doneEl')
async function saved(now: AdminCard) {
  drafts.value[id] = fresh(now)
  card.value = now
  done.value = true
  await nextTick()
  doneEl.value?.focus()
}
watch(() => card.value && dirty(), (changed) => {
  if (changed) done.value = false
})

// ---------- deleting ----------
const flash = useCardFlash()
const removing = ref(false)
const problem = ref<string | null>(null)
const problemEl = useTemplateRef<HTMLElement>('problemEl')
const confirmEl = useTemplateRef<{ ask: () => Promise<boolean> }>('confirmEl')
onRelogin(() => {
  if (problem.value === EXPIRED_TEXT) problem.value = RELOGGED_TEXT
})
async function remove() {
  problem.value = null
  if (!card.value || !await confirmEl.value!.ask()) return
  removing.value = true
  const { cardNumber, rarity } = card.value
  const answer = await call('/admin/cards/' + id, { method: 'DELETE' })
  removing.value = false
  if (answer.ok || answer.error.code === 'CARD_NOT_FOUND') {
    delete drafts.value[id]
    card.value = null
    flash.value = answer.ok ? `已刪除 ${cardNumber} ${RARITY_TEXT[rarity]}。` : `${cardNumber} ${RARITY_TEXT[rarity]}先前已經被刪除了。`
    return navigateTo(back.value, { replace: true })
  }
  if (answer.error.code === 'CARD_HAS_SALES') {
    const { saleCount } = (answer.error.details[0] ?? {}) as { saleCount?: number }
    card.value = { ...card.value, saleCount: saleCount ?? card.value.saleCount }
    problem.value = '沒有刪除：這張卡剛才有了成交。'
  }
  else problem.value = cardFailureText(answer.error)
  await nextTick()
  problemEl.value?.focus()
}
</script>

<template>
  <div>
    <p><NuxtLink class="crumb" :to="back"><AppIcon name="left" small />卡片目錄</NuxtLink></p>
    <template v-if="card && draft">
      <h1 class="ad-brk" :lang="name!.lang">{{ name!.text }}</h1>
      <p class="ad-by sub"><span class="nw">{{ card.cardNumber }}</span><span class="nw">第 {{ card.series }} 期</span><span class="rar" :class="card.rarity"><i />{{ RARITY_TEXT[card.rarity] }}</span></p>
      <div class="ad-split">
        <AdminCardForm v-model:draft="draft" :card="edit!.base" :conflicts="edit!.conflicts" @saved="saved" @stale="stale" @restored="edit!.merged = null">
          <template #notice>
            <p v-if="mergedText" ref="mergedEl" class="ad-box" tabindex="-1"><AppIcon name="warn" /><span>{{ mergedText }}</span></p>
            <p v-else-if="done" ref="doneEl" class="ad-box ok" tabindex="-1"><AppIcon name="check" /><span>已儲存。</span></p>
          </template>
        </AdminCardForm>
        <section class="ad-side">
          <h2 class="ad-h2">這張卡</h2>
          <dl class="ad-facts ad-about">
            <div><dt>成交</dt><dd><NuxtLink v-if="card.saleCount" class="lnk ad-tap" :to="`/admin/sales?cardId=${card.id}`">{{ formatNumber(card.saleCount) }} 筆</NuxtLink><template v-else>0 筆</template><span class="sub">，示範與真實合計</span></dd></div>
            <div><dt>網站上的頁面</dt><dd><a class="lnk ad-tap" :href="`/cards/${card.id}`" target="_blank" rel="noopener">看這張卡<AppIcon name="external" small /><span class="vh">（新分頁）</span></a></dd></div>
          </dl>
          <h2 class="ad-h2">刪除</h2>
          <p v-if="problem" ref="problemEl" class="ad-box bad" role="alert" tabindex="-1"><AppIcon name="warn" /><span>{{ problem }}</span></p>
          <p v-if="card.saleCount" class="ad-none">有 {{ formatNumber(card.saleCount) }} 筆成交，不能刪除，否則那些成交會不知道是哪張卡。資料有錯就直接修改。</p>
          <template v-else>
            <p class="ad-none">還沒有成交，可以刪除。刪除後不能復原。</p>
            <button type="button" class="btn" :disabled="removing" @click="remove">{{ removing ? '刪除中…' : '刪除這張卡' }}</button>
          </template>
        </section>
      </div>
      <AdminConfirm ref="confirmEl" title="刪除這張卡？" yes="刪除">
        <AdminCard :card="card" />
        <p>卡名、俗稱會一起刪除，不能復原。</p>
      </AdminConfirm>
    </template>
    <template v-else-if="error?.status === 404">
      <h1>沒有這張卡</h1>
      <p class="ad-none">可能已經刪除了。</p>
    </template>
    <template v-else>
      <h1>編輯卡片</h1>
      <LoadingRows v-if="pending" />
    </template>
    <AdminFailure v-if="error && error.status !== 404" what="卡片" :error="error" @retry="refresh()" />
  </div>
</template>
