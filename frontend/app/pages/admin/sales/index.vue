<script setup lang="ts">
import type { AdminPlatformsData, AdminSaleListData, CardSummary } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: '成交紀錄' })

const route = useRoute()
const site = useSiteState()
const { data: platforms } = useAdminGet<AdminPlatformsData>('/admin/platforms')

// ---------- filters, kept in the address ----------
const text = (name: string, pattern: RegExp): string => {
  const value = route.query[name]
  return typeof value === 'string' && pattern.test(value) ? value : ''
}
const filters = computed(() => ({
  q: typeof route.query.q === 'string' ? route.query.q.trim().slice(0, 200) : '',
  platform: text('platform', /^[a-z0-9_-]{1,60}$/),
  link: text('link', /^(unknown|alive|dead)$/),
  isDemo: text('isDemo', /^(true|false)$/),
  cardId: text('cardId', /^[1-9]\d{0,17}$/),
  page: text('page', /^[1-9]\d{0,5}$/),
}))
type Filters = typeof filters.value
const filterLink = (change: Partial<Filters>) => {
  // Another filter makes another list: it starts at page 1.
  const next = { ...filters.value, page: '', ...change }
  return { path: '/admin/sales', query: Object.fromEntries(Object.entries(next).filter(([k, v]) => v && !(k === 'page' && v === '1'))) }
}
const setFilter = (name: 'platform' | 'link' | 'isDemo', event: Event) => navigateTo(filterLink({ [name]: (event.target as HTMLSelectElement).value }), { replace: true })
const none = { q: '', platform: '', link: '', isDemo: '', cardId: '' } as const
const filtered = computed(() => Object.keys(none).some((key) => filters.value[key as keyof typeof none]))
const keyword = ref(filters.value.q)
watch(() => filters.value.q, (q) => (keyword.value = q))
const search = () => navigateTo(filterLink({ q: keyword.value.trim() }), { replace: true })

const { data, error, pending, refresh } = useAdminGet<AdminSaleListData>(() =>
  `/admin/sales?${new URLSearchParams(Object.entries(filters.value).filter(([, v]) => v))}`)
const address = useSaleListAddress()
watch(() => route.fullPath, (path) => {
  if (route.path === '/admin/sales') address.value = path
}, { immediate: true })

// The card a list is narrowed to. Its own list may be empty, so it is asked for.
const { call } = useAdminApi()
const only = shallowRef<CardSummary | null>(null)
watch(() => filters.value.cardId, async (id) => {
  only.value = null
  if (!id) return
  const answer = await call<CardSummary>(`/admin/cards/${id}`)
  if (answer.ok && id === filters.value.cardId) only.value = answer.data
}, { immediate: true })

// ---------- turning a page ----------
const range = computed(() => {
  const { total, page, pageSize, items } = data.value!
  const from = (page - 1) * pageSize + 1
  return total > pageSize && items.length ? `第 ${formatNumber(from)}–${formatNumber(from + items.length - 1)} 筆，共 ${formatNumber(total)} 筆，新的在前` : `共 ${formatNumber(total)} 筆，新的在前`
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

const flash = useSaleFlash()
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
      <h1>成交紀錄</h1>
      <div class="ad-btns"><NuxtLink class="btn pri" to="/admin/sales/new">手動新增</NuxtLink></div>
    </div>
    <p v-if="said" ref="saidEl" class="ad-box ok" role="status" tabindex="-1"><AppIcon name="check" /><span>{{ said }}</span></p>

    <div v-if="!data || data.total || filtered" class="ad-find">
      <form role="search" class="ad-line2" @submit.prevent="search">
        <input v-model="keyword" class="ad-i" type="search" aria-label="搜尋成交" placeholder="卡名、卡號、標題、商品編號或網址" autocomplete="off" spellcheck="false" maxlength="200" enterkeyhint="search">
        <button type="submit" class="btn"><AppIcon name="search" />搜尋</button>
      </form>
      <div class="ad-fil">
        <span class="sel">
          <select aria-label="平台" :value="filters.platform" @change="setFilter('platform', $event)">
            <option value="">全部平台</option><option v-for="p in platforms?.items ?? []" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select><AppIcon name="down" />
        </span>
        <span class="sel">
          <select aria-label="連結狀態" :value="filters.link" @change="setFilter('link', $event)">
            <option value="">連結不限</option><option v-for="s in LINK_STATUSES" :key="s" :value="s">連結{{ LINK_TEXT[s] }}</option>
          </select><AppIcon name="down" />
        </span>
        <span class="sel">
          <select aria-label="資料種類" :value="filters.isDemo" @change="setFilter('isDemo', $event)">
            <option value="">示範與真實</option><option value="true">只看示範</option><option value="false">只看真實</option>
          </select><AppIcon name="down" />
        </span>
        <NuxtLink v-if="filters.cardId" class="chip" :to="filterLink({ cardId: '' })">只看 {{ only ? `${only.cardNumber} ${RARITY_TEXT[only.rarity]}` : '一張卡' }}<AppIcon name="close" small /><span class="vh">，取消</span></NuxtLink>
        <NuxtLink v-if="filtered" class="chip clr" :to="filterLink(none)">清除條件</NuxtLink>
      </div>
    </div>

    <AdminFailure v-if="error" what="成交紀錄" :error="error" @retry="refresh()" />
    <LoadingRows v-if="pending && !data" />

    <template v-if="data">
      <div v-if="!data.total && !filtered" class="state">
        <p class="msg">還沒有成交</p>
        <p>從平台的已售出頁面貼上最快，也可以用 CSV 或一筆一筆輸入。</p>
        <div class="ad-acts">
          <NuxtLink class="btn pri" to="/admin/paste">貼上成交</NuxtLink>
          <NuxtLink class="btn" to="/admin/sales/new">手動新增</NuxtLink>
        </div>
      </div>
      <div v-else-if="!data.total" class="state">
        <p class="msg">沒有符合的成交</p>
        <NuxtLink class="btn" :to="filterLink(none)">清除條件</NuxtLink>
      </div>
      <div v-else-if="!data.items.length" class="state">
        <p class="msg">沒有第 {{ data.page }} 頁</p>
        <NuxtLink class="btn" :to="filterLink({ page: String(data.pageCount) })">看最後一頁</NuxtLink>
      </div>
      <div v-else :class="{ dim: pending }">
        <p ref="countEl" class="sub ad-count" tabindex="-1">{{ range }}</p>
        <table class="t ad-t ad-cards ad-sales">
          <thead>
            <tr><th scope="col">卡片</th><th scope="col">稀有度</th><th scope="col">分數</th><th scope="col" class="r">價格</th><th scope="col">成交日</th><th scope="col">平台</th><th scope="col">連結</th><th scope="col">種類</th></tr>
          </thead>
          <tbody>
            <tr v-for="s in data.items" :key="s.id">
              <th scope="row">
                <NuxtLink class="ad-name" :to="`/admin/sales/${s.id}`"><CardThumb :card="s.card" :size="44" /><span><span class="nm" :lang="pickName(s.card.names, 'zh-TW').lang">{{ pickName(s.card.names, 'zh-TW').text }}</span><span class="meta"><span class="nw">{{ s.card.cardNumber }}</span><span class="nw">#{{ s.id }}</span></span><span v-if="s.title" class="ad-ti" lang="ja">{{ s.title }}</span></span></NuxtLink>
              </th>
              <td><b class="rar" :class="s.card.rarity"><i />{{ RARITY_TEXT[s.card.rarity] }}</b></td>
              <td class="nw"><b>{{ formatGradeLabel(s.grade) }}</b></td>
              <td class="r"><b class="yen">{{ formatYen(s.priceJpy) }}</b></td>
              <td class="nw">{{ formatSoldOn(s.soldOn, s.soldOnApprox, site.today) }}</td>
              <td>{{ s.platform.name }}</td>
              <td><span :class="s.linkStatus === 'dead' ? 'tag warn' : 'sub'"><span class="ad-k">連結</span>{{ LINK_TEXT[s.linkStatus] }}</span></td>
              <td><AdminDatasetTag :is-demo="s.isDemo" /></td>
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
