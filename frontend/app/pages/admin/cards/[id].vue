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

// Unsaved changes stay while another back-office page is looked at.
const drafts = useState<Record<string, CardForm>>('adminCardEdits', () => ({}))
const draft = computed({
  get: () => drafts.value[id]!,
  set: (form) => (drafts.value[id] = form),
})
const clean = () => !card.value || !drafts.value[id] || !changedFields(drafts.value[id], card.value).length
watch(card, (now, was) => {
  // A second reading must not undo what has been typed since the first.
  if (now && (!drafts.value[id] || (was && !changedFields(drafts.value[id], was).length))) drafts.value[id] = cardToForm(now)
}, { flush: 'sync', immediate: true })
onBeforeUnmount(() => {
  if (clean()) delete drafts.value[id]
})

const done = ref(false)
const doneEl = useTemplateRef<HTMLElement>('doneEl')
async function saved(now: AdminCard) {
  drafts.value[id] = cardToForm(now)
  card.value = now
  done.value = true
  await nextTick()
  doneEl.value?.focus()
}
watch(() => card.value && !clean(), (dirty) => {
  if (dirty) done.value = false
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
        <AdminCardForm v-model:draft="draft" :card="card" @saved="saved">
          <template #notice>
            <p v-if="done" ref="doneEl" class="ad-box ok" tabindex="-1"><AppIcon name="check" /><span>已儲存。</span></p>
          </template>
        </AdminCardForm>
        <section class="ad-side">
          <h2 class="ad-h2">這張卡</h2>
          <dl class="ad-facts ad-about">
            <div><dt>成交</dt><dd>{{ formatNumber(card.saleCount) }} 筆<span class="sub">，示範與真實合計</span></dd></div>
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
