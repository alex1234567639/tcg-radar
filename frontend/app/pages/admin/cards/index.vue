<script setup lang="ts">
import type { AdminCardListData } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: '卡片目錄' })

const route = useRoute()
const MISSING = { 'zh-TW': '缺中文名', ja: '缺日文名', en: '缺英文名', otherRarities: '其他稀有度不確定' } as const

// ---------- filters, kept in the address ----------
const one = <T extends string>(name: string, allowed: readonly T[]): T | '' => allowed.find((a) => a === route.query[name]) ?? ''
const filters = computed(() => ({
  q: typeof route.query.q === 'string' ? route.query.q.trim().slice(0, 100) : '',
  series: one('series', SERIES.map(String)),
  rarity: one('rarity', ['relief', 'holographic']),
  missing: one('missing', Object.keys(MISSING)),
  page: /^[1-9]\d{0,5}$/.test(String(route.query.page ?? '')) ? String(route.query.page) : '',
}))
type Filters = typeof filters.value
const filterLink = (change: Partial<Filters>) => {
  // Another filter makes another list: it starts at page 1.
  const next = { ...filters.value, page: '', ...change }
  return { path: '/admin/cards', query: Object.fromEntries(Object.entries(next).filter(([k, v]) => v && !(k === 'page' && v === '1'))) }
}
const setFilter = (name: 'series' | 'rarity' | 'missing', event: Event) => navigateTo(filterLink({ [name]: (event.target as HTMLSelectElement).value }), { replace: true })
const none = { q: '', series: '', rarity: '', missing: '' } as const
const filtered = computed(() => Boolean(filters.value.q || filters.value.series || filters.value.rarity || filters.value.missing))
const keyword = ref(filters.value.q)
watch(() => filters.value.q, (q) => (keyword.value = q))
const search = () => navigateTo(filterLink({ q: keyword.value.trim() }), { replace: true })

const { data, error, pending, refresh } = useAdminGet<AdminCardListData>(() =>
  `/admin/cards?${new URLSearchParams(Object.entries(filters.value).filter(([, v]) => v))}`)
const address = useCardListAddress()
watch(() => route.fullPath, (path) => {
  if (route.path === '/admin/cards') address.value = path
}, { immediate: true })

// A number that found nothing is most likely a card still to be added.
const newNumber = computed(() => (data.value?.total === 0 && !filters.value.series && !filters.value.rarity && !filters.value.missing ? readCardNumber(filters.value.q) : null))

// ---------- turning a page ----------
const range = computed(() => {
  const { total, page, pageSize, items } = data.value!
  const from = (page - 1) * pageSize + 1
  return total > pageSize && items.length ? `第 ${formatNumber(from)}–${formatNumber(from + items.length - 1)} 張，共 ${formatNumber(total)} 張` : `共 ${formatNumber(total)} 張`
})
const countEl = useTemplateRef<HTMLElement>('countEl')
let turned = false
watch(data, async () => {
  if (!turned) return
  turned = false
  await nextTick()
  window.scrollTo(0, 0)
  moveFocus(countEl.value, { preventScroll: true })
})

const flash = useCardFlash()
const said = ref(flash.value)
const saidEl = useTemplateRef<HTMLElement>('saidEl')
onMounted(() => {
  flash.value = null
  saidEl.value?.focus()
})
</script>

<template>
  <div>
    <div class="ad-hd">
      <h1>卡片目錄</h1>
      <div v-if="data && (data.total || filtered)" class="ad-btns">
        <NuxtLink class="btn" to="/admin/cards/import">匯入卡片 CSV</NuxtLink>
        <NuxtLink class="btn pri" to="/admin/cards/new">新增卡片</NuxtLink>
      </div>
    </div>
    <p v-if="said" ref="saidEl" class="ad-box ok" role="status" tabindex="-1"><AppIcon name="check" /><span>{{ said }}</span></p>

    <div v-if="!data || data.total || filtered" class="ad-find">
      <form role="search" class="ad-line2" @submit.prevent="search">
        <input v-model="keyword" class="ad-i" type="search" aria-label="搜尋卡片" placeholder="卡名、卡號或俗稱" autocomplete="off" spellcheck="false" maxlength="100" enterkeyhint="search">
        <button type="submit" class="btn"><AppIcon name="search" />搜尋</button>
      </form>
      <div class="ad-fil">
        <span class="sel">
          <select aria-label="期別" :value="filters.series" @change="setFilter('series', $event)">
            <option value="">全部期別</option><option v-for="n in SERIES" :key="n" :value="String(n)">第 {{ n }} 期</option>
          </select><AppIcon name="down" />
        </span>
        <span class="sel">
          <select aria-label="稀有度" :value="filters.rarity" @change="setFilter('rarity', $event)">
            <option value="">浮雕與雷射</option><option value="relief">只看浮雕</option><option value="holographic">只看雷射</option>
          </select><AppIcon name="down" />
        </span>
        <span class="sel">
          <select aria-label="缺資料" :value="filters.missing" @change="setFilter('missing', $event)">
            <option value="">完整與缺資料</option><option v-for="(label, key) in MISSING" :key="key" :value="key">{{ label }}</option>
          </select><AppIcon name="down" />
        </span>
        <NuxtLink v-if="filtered" class="chip clr" :to="filterLink(none)">清除條件</NuxtLink>
      </div>
    </div>

    <AdminFailure v-if="error" what="卡片目錄" :error="error" @retry="refresh()" />
    <LoadingRows v-if="pending && !data" />

    <template v-if="data">
      <div v-if="!data.total && !filtered" class="state">
        <p class="msg">目錄還是空的</p>
        <p>先有卡片，成交才對得到是哪一張。手邊有清單的話，用 CSV 一次匯入最快。</p>
        <div class="ad-acts">
          <NuxtLink class="btn pri" to="/admin/cards/import">匯入卡片 CSV</NuxtLink>
          <NuxtLink class="btn" to="/admin/cards/new">先新增一張</NuxtLink>
        </div>
      </div>
      <div v-else-if="!data.total" class="state">
        <p class="msg">沒有符合的卡片</p>
        <p v-if="filters.q">搜尋的是「{{ filters.q }}」。英數要打兩個字以上，也可以打日文名或俗稱。</p>
        <div class="ad-acts">
          <NuxtLink v-if="newNumber" class="btn pri" :to="newCardLink(newNumber)">新增 {{ newNumber }}</NuxtLink>
          <NuxtLink class="btn" :to="filterLink(none)">清除條件</NuxtLink>
        </div>
      </div>
      <div v-else-if="!data.items.length" class="state">
        <p class="msg">沒有第 {{ data.page }} 頁</p>
        <p>符合的卡片只有 {{ data.pageCount }} 頁。</p>
        <NuxtLink class="btn" :to="filterLink({ page: String(data.pageCount) })">看最後一頁</NuxtLink>
      </div>
      <div v-else :class="{ dim: pending }">
        <p ref="countEl" class="sub ad-count" tabindex="-1">{{ range }}</p>
        <table class="t ad-t ad-cards">
          <thead>
            <tr><th scope="col">卡片</th><th scope="col">卡號</th><th scope="col">期別</th><th scope="col">稀有度</th><th scope="col">卡名</th><th scope="col">其他稀有度</th><th scope="col" class="r">成交</th></tr>
          </thead>
          <tbody>
            <tr v-for="c in data.items" :key="c.id">
              <th scope="row"><NuxtLink class="ad-name" :to="`/admin/cards/${c.id}`"><CardThumb :card="c" :size="44" /><span class="nm" :lang="pickName(c.names, 'zh-TW').lang">{{ pickName(c.names, 'zh-TW').text }}</span></NuxtLink></th>
              <td class="nw">{{ c.cardNumber }}</td>
              <td class="nw">第 {{ c.series }} 期</td>
              <td><b class="rar" :class="c.rarity"><i />{{ RARITY_TEXT[c.rarity] }}</b></td>
              <td><span v-if="missingNames(c).length" class="tag warn">缺{{ missingNames(c).join('、') }}</span><span v-else class="sub">三語都有</span></td>
              <td><span class="ad-k">其他稀有度 </span><span :class="c.otherRarities === 'unknown' ? 'tag warn' : 'sub'">{{ OTHER_RARITIES_TEXT[c.otherRarities] }}</span></td>
              <td class="r"><span class="ad-k">成交 </span>{{ formatNumber(c.saleCount) }}<span class="ad-k"> 筆</span></td>
            </tr>
          </tbody>
        </table>
        <nav v-if="data.pageCount > 1" class="mpgr" aria-label="分頁" @click="turned = true">
          <NuxtLink v-if="data.page > 1" class="btn" :to="filterLink({ page: String(data.page - 1) })" :aria-current="undefined">上一頁</NuxtLink>
          <span v-else class="btn off" aria-disabled="true">上一頁</span>
          <span>第 {{ data.page }} / {{ data.pageCount }} 頁</span>
          <NuxtLink v-if="data.page < data.pageCount" class="btn" :to="filterLink({ page: String(data.page + 1) })" :aria-current="undefined">下一頁</NuxtLink>
          <span v-else class="btn off" aria-disabled="true">下一頁</span>
        </nav>
      </div>
    </template>
  </div>
</template>
