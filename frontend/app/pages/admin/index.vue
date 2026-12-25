<script setup lang="ts">
import type { AdminCardListData, AdminSaleListData, ImportRecord, Paged, ReviewListData } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: '後台' })

const site = useSiteState()
const confirm = useAdminGet<ReviewListData>('/admin/reviews?verdict=needs_review&limit=1')
const skip = useAdminGet<ReviewListData>('/admin/reviews?verdict=rejected&limit=1')
const imports = useAdminGet<Paged<ImportRecord>>('/admin/imports?limit=5')
const sales = useAdminGet<AdminSaleListData>('/admin/sales')
const cards = useAdminGet<AdminCardListData>('/admin/cards')
const unsure = useAdminGet<AdminCardListData>('/admin/cards?missing=otherRarities')
const unsent = useUnsentPaste()
const cardTotal = computed(() => cards.data.value?.total ?? null)
const total = computed(() =>
  confirm.data.value && skip.data.value ? confirm.data.value.total + skip.data.value.total : null)
const reviewError = computed(() => confirm.error.value ?? skip.error.value)
function retryReviews() {
  confirm.refresh()
  skip.refresh()
}
</script>

<template>
  <div>
    <h1>總覽</h1>
    <AdminFailure v-if="reviewError" what="待審筆數" :error="reviewError" @retry="retryReviews" />
    <AdminFailure v-if="cards.error.value" what="卡片總數" :error="cards.error.value" @retry="cards.refresh()" />
    <ul class="ad-jobs">
      <li>
        <NuxtLink to="/admin/paste">
          <b>貼上成交</b>
          <span class="sub">在已售出的搜尋結果按 ⌘A、⌘C，貼進來核對後收錄</span>
          <span v-if="unsent" class="ad-big">{{ unsent }}<small> 筆還沒送出</small></span>
          <AppIcon name="right" />
        </NuxtLink>
      </li>
      <li>
        <NuxtLink to="/admin/reviews">
          <b>審核待審成交</b>
          <span v-if="total !== null" class="sub">需要確認 {{ confirm.data.value?.total }} 筆，建議略過 {{ skip.data.value?.total }} 筆</span>
          <span v-else class="sub">逐筆選卡片與分數，核准或略過</span>
          <span class="ad-big">{{ total === null ? '…' : formatNumber(total) }}<small> 筆</small></span>
          <AppIcon name="right" />
        </NuxtLink>
      </li>
      <li>
        <NuxtLink to="/admin/imports">
          <b>匯入 CSV</b><span class="sub">先檢查每一列，再決定要不要寫入</span><AppIcon name="right" />
        </NuxtLink>
      </li>
      <li>
        <NuxtLink to="/admin/sales">
          <b>成交紀錄</b><span class="sub">查、修改、刪除，標記失效的連結</span>
          <span class="ad-big">{{ sales.data.value ? formatNumber(sales.data.value.total) : '…' }}<small> 筆</small></span>
          <AppIcon name="right" />
        </NuxtLink>
      </li>
      <li>
        <NuxtLink to="/admin/sales/new">
          <b>手動新增成交</b><span class="sub">一次一筆，可以連續輸入</span><AppIcon name="right" />
        </NuxtLink>
      </li>
      <li>
        <NuxtLink to="/admin/cards">
          <b>卡片目錄</b>
          <span v-if="cardTotal === 0" class="sub">還是空的，先匯入卡片，成交才對得到</span>
          <span v-else-if="unsure.data.value?.total" class="sub">{{ formatNumber(unsure.data.value.total) }} 張的其他稀有度還不確定，沒寫稀有度的成交會進待審</span>
          <span v-else class="sub">新增、修改卡片，或用 CSV 一次匯入</span>
          <span class="ad-big">{{ cardTotal === null ? '…' : formatNumber(cardTotal) }}<small> 張</small></span>
          <AppIcon name="right" />
        </NuxtLink>
      </li>
    </ul>

    <h2 class="ad-h2">最近匯入</h2>
    <AdminFailure v-if="imports.error.value" what="匯入紀錄" :error="imports.error.value" @retry="imports.refresh()" />
    <LoadingRows v-if="imports.pending.value && !imports.data.value" />
    <AdminImportTable v-else-if="imports.data.value?.items.length" :items="imports.data.value.items" :today="site.today" />
    <p v-else-if="imports.data.value" class="sub ad-none">還沒有匯入過。</p>
  </div>
</template>
