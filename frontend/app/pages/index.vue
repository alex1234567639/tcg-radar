<script setup lang="ts">
import type { HomeData } from '~/types/api'
import { parseGradeToken } from '#core/list-query.ts'

const { t } = useI18n()
const localePath = useLocalePath()
const listLink = useListLink()
const { data, meta, error, pending, refresh } = await useApi<HomeData>('/home')

useSeoMeta({
  title: () => t('home.heroTitle'),
  description: () => t('meta.description'),
})

// Examples come from the site's own data, so they always find something.
const examples = computed(() => {
  const cards = [...new Map((data.value?.recentSales ?? []).map((s) => [s.card.id, s.card])).values()]
  const read = [
    (i: number) => ({ text: cards[i]?.names['zh-TW'], lang: 'zh-Hant' }),
    (i: number) => ({ text: cards[i]?.cardNumber, lang: undefined }),
    (i: number) => ({ text: cards[i]?.names.ja, lang: 'ja' }),
    (i: number) => ({ text: cards[i]?.names.en, lang: 'en' }),
  ]
  const found: { text: string, lang: string | undefined }[] = []
  read.forEach((get, i) => {
    const { text, lang } = get(i % Math.max(cards.length, 1))
    if (text && !found.some((f) => f.text === text)) found.push({ text, lang })
  })
  return found
})

const movers = computed(() => [
  { key: 'risers', items: data.value?.movers.up ?? [] },
  { key: 'fallers', items: data.value?.movers.down ?? [] },
])
const topCount = computed(() => Math.max(1, ...(data.value?.mostTraded.items.map((i) => i.count) ?? [])))
const pctOf = (change: HomeData['movers']['up'][number]['stats']['change']) => (change.available ? change.pct : 0)
// Only tokens the shared parser accepts are shown as grades.
const gradeOf = (token: string) => (parseGradeToken(token) ? token : undefined)
</script>

<template>
  <section class="hero">
    <div class="wrap">
      <div>
        <h1><Clauses :text="$t('home.heroTitle')" /></h1>
        <SearchBox variant="hero" />
        <div v-if="examples.length" class="try">
          <span>{{ $t('home.tryLabel') }}</span>
          <NuxtLink v-for="item in examples" :key="item.text" :to="listLink({ q: item.text })" :lang="item.lang">{{ item.text }}</NuxtLink>
        </div>
      </div>
      <div class="pair">
        <NuxtLink :to="listLink({ rarity: ['relief'] })">
          <RarityPlate glyph="闢" rarity="relief" />
          <span><strong>{{ $t('common.rarity.relief') }}</strong><span v-if="$i18n.locale !== 'ja'" class="sub dsk" lang="ja">レリーフ</span></span>
        </NuxtLink>
        <NuxtLink :to="listLink({ rarity: ['holographic'] })">
          <RarityPlate glyph="虹" rarity="holographic" />
          <span><strong>{{ $t('common.rarity.holographic') }}</strong><span v-if="$i18n.locale !== 'ja'" class="sub dsk" lang="ja">ホログラフィック</span></span>
        </NuxtLink>
      </div>
    </div>
  </section>

  <SeriesTabs />

  <div v-if="error && data" class="wrap"><ErrorState @retry="refresh" /></div>
  <div v-if="!data" class="wrap home-wait">
    <ErrorState v-if="error && !pending" @retry="refresh" />
    <LoadingRows v-else :rows="6" />
  </div>

  <div v-else class="wrap home" :class="{ dim: pending }">
    <section>
      <div class="hd">
        <h2>{{ $t('home.recentSales') }}</h2>
        <DemoTag :show="meta?.isDemo" />
        <NuxtLink class="lnk more" :to="listLink()">{{ $t('home.viewAll') }}</NuxtLink>
      </div>
      <ul v-if="data.recentSales.length" class="rows recent">
        <li v-for="item in data.recentSales" :key="item.sale.id">
          <SaleRow :card="item.card" :sale="item.sale" />
        </li>
      </ul>
      <p v-else class="note">{{ $t('states.noSales') }}</p>
    </section>

    <div class="stack">
      <section>
        <div class="hd">
          <h2>{{ $t('home.movers') }}</h2>
          <DemoTag :show="meta?.isDemo" />
          <span class="sub">{{ $t('home.moversNote', { days: data.movers.period }) }}</span>
        </div>
        <div class="mv">
          <div v-for="group in movers" :key="group.key">
            <h3>{{ $t(`home.${group.key}`) }}</h3>
            <ul v-if="group.items.length" class="rows">
              <li v-for="item in group.items" :key="`${item.card.id}-${item.stats.grade}`">
                <CardRow :card="item.card" :grade="gradeOf(item.stats.grade)" :size="44">
                  <Change :pct="pctOf(item.stats.change)" />
                </CardRow>
              </li>
            </ul>
            <p v-else class="none">{{ $t('home.noMovers') }}</p>
          </div>
        </div>
        <p class="note"><Clauses :text="$t('home.moversFootnote')" /></p>
      </section>

      <section>
        <div class="hd">
          <h2>{{ $t('home.mostTraded') }}</h2>
          <DemoTag :show="meta?.isDemo" />
          <span class="sub">{{ $t('home.mostTradedNote', { days: data.mostTraded.period }) }}</span>
        </div>
        <ul v-if="data.mostTraded.items.length" class="bars">
          <li v-for="item in data.mostTraded.items" :key="item.card.id">
            <CardThumb :card="item.card" :size="44" />
            <NuxtLink :to="localePath(`/cards/${item.card.id}`)">
              <span class="nm"><CardName :names="item.card.names" /></span>
              <span class="meta"><span class="nw">{{ item.card.cardNumber }}</span><RarityMark :rarity="item.card.rarity" /></span>
              <span class="bar" :style="{ display: 'block', width: `${(item.count / topCount) * 100}%` }" />
            </NuxtLink>
            <span class="qty">{{ $t('home.salesCount', { count: item.count }, item.count) }}</span>
          </li>
        </ul>
        <p v-else class="note">{{ $t('states.noSales') }}</p>
      </section>
    </div>
  </div>
</template>
