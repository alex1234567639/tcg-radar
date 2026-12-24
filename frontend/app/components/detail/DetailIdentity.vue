<script setup lang="ts">
import type { CardDetailData, LocalizedNames } from '~/types/api'

const props = defineProps<{ detail: CardDetailData }>()
const route = useRoute()
const { locale } = useI18n()
const localePath = useLocalePath()
const arrival = useFocusOnArrival()
arrival.claim()

const card = computed(() => props.detail.card)
// The other two languages, under the title.
const others = computed(() => {
  const shown = pickName(card.value.names, locale.value)
  return (['ja', 'en', 'zh-TW'] as (keyof LocalizedNames)[])
    .map((key) => ({ text: card.value.names[key], lang: key === 'zh-TW' ? 'zh-Hant' : key }))
    .filter((n) => n.text && n.lang !== shown.lang)
})

const rarities = computed(() => [
  { id: card.value.id, rarity: card.value.rarity, current: true },
  ...props.detail.otherRarities.map((o) => ({ ...o, current: false })),
].sort((a, b) => Number(a.rarity === 'relief') - Number(b.rarity === 'relief')))

// The period and grade carry over to the other rarity; a comparison does not.
function link(id: string) {
  const { grade, period } = route.query
  return localePath({ path: `/cards/${id}`, query: { ...(grade ? { grade } : {}), ...(period ? { period } : {}) } })
}
// The switch is rebuilt with the other card's page; keep the focus on it.
function follow(event: MouseEvent, id: string) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return
  arrival.request(link(id), '.sib a[aria-current]')
}
</script>

<template>
  <section class="idn">
    <CardThumb :card="card" detail />
    <div class="idn-name">
      <h1><CardName :names="card.names" /></h1>
      <p v-if="others.length" class="alt">
        <span v-for="n in others" :key="n.lang" class="ln2" :lang="n.lang">{{ n.text }}</span>
      </p>
      <p class="idmk mob-only"><RarityMark :rarity="card.rarity" /></p>
    </div>
    <dl class="facts">
      <div><dt>{{ $t('detail.cardNumber') }}</dt><dd class="nw">{{ card.cardNumber }}</dd></div>
      <div><dt>{{ $t('detail.series') }}</dt><dd class="nw">{{ $t('list.seriesLong', { series: card.series }) }}</dd></div>
      <div><dt>{{ $t('detail.rarity') }}</dt><dd><RarityMark :rarity="card.rarity" /></dd></div>
    </dl>
    <div v-if="detail.otherRarities.length" class="idn-side">
      <p class="sub dsk">{{ $t('detail.rarityNote') }}</p>
      <div class="sib" role="group" :aria-label="$t('detail.siblingGroup')">
        <NuxtLink v-for="r in rarities" :key="r.id" :to="link(r.id)" :aria-current="r.current ? 'true' : undefined" replace @click="follow($event, r.id)">
          <RarityMark :rarity="r.rarity" />
        </NuxtLink>
      </div>
    </div>
  </section>
</template>
