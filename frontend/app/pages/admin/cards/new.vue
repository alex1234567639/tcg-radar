<script setup lang="ts">
import type { AdminCard } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: '新增卡片' })

const route = useRoute()
const back = useCardListAddress()
// Kept outside the page, so a look at another back-office page does not throw the entry away.
const draft = useState<CardForm>('adminCardDraft', () => emptyCardForm())
const saved = useState<AdminCard[]>('adminCardSaved', () => [])

// Asked for one number: start with that card, and do not mix it with what was typed for another.
const wanted = readCardNumber(String(route.query.number ?? ''))
const rarity = (['relief', 'holographic'] as const).find((r) => r === route.query.rarity) ?? null
if (wanted && (readCardNumber(draft.value.cardNumber) !== wanted || (rarity && draft.value.rarity && draft.value.rarity !== rarity))) {
  draft.value = emptyCardForm({ cardNumber: wanted, rarity })
}
else if (wanted && rarity) draft.value.rarity = rarity

const added = ref<AdminCard | null>(null)
async function next(card: AdminCard) {
  saved.value.unshift(card)
  added.value = card
  draft.value = emptyCardForm({ cardNumber: numberPrefix(card.cardNumber), series: card.series, seriesFrom: card.setCode })
  await nextTick()
  const input = document.getElementById('f-cardNumber') as HTMLInputElement | null
  input?.focus()
  input?.setSelectionRange(input.value.length, input.value.length)
}
</script>

<template>
  <div>
    <p><NuxtLink class="crumb" :to="back"><AppIcon name="left" small />卡片目錄</NuxtLink></p>
    <div class="ad-hd">
      <h1>新增卡片</h1>
      <NuxtLink class="btn" to="/admin/cards/import">一次新增很多張</NuxtLink>
    </div>
    <div class="ad-split">
      <AdminCardForm v-model:draft="draft" @saved="next">
        <template #notice>
          <p v-if="added" class="ad-box ok"><AppIcon name="check" /><span>已新增 {{ added.cardNumber }} {{ RARITY_TEXT[added.rarity] }}。{{ added.cardNumber === wanted ? '回到原本的分頁就能選到它；也可以接著輸入下一張。' : '系列代號與期別留著，可以接著輸入下一張。' }}</span></p>
        </template>
      </AdminCardForm>
      <section class="ad-side">
        <h2 class="ad-h2">這次已新增 <span class="sub">{{ saved.length }} 張</span></h2>
        <p v-if="!saved.length" class="sub ad-none">新增後會列在這裡，點了可以再修改。</p>
        <ul v-else>
          <li v-for="card in saved" :key="card.id"><NuxtLink class="ad-saved" :to="`/admin/cards/${card.id}`"><AdminCard :card="card" /></NuxtLink></li>
        </ul>
      </section>
    </div>
  </div>
</template>
