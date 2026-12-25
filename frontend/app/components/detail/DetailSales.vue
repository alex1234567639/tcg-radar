<script setup lang="ts">
import { convertJpy } from '#core/currency.ts'
import type { CardSalesData, Sale } from '~/types/api'

// `base` carries grade and period together, so that changing both is one request.
const props = defineProps<{ base: string, dim: boolean }>()
const { currency } = useCurrency()
const site = useSiteState()
const nuxtApp = useNuxtApp()
const request = useApiClient()

// The server (and hydration) cannot know the width: it loads the desktop amount and CSS hides two rows.
const firstLimit = () =>
  import.meta.client && !nuxtApp.isHydrating && window.matchMedia('(max-width: 899.98px)').matches
    ? FIRST_SALES.mobile
    : FIRST_SALES.desktop

const path = computed(() => `${props.base}&limit=${firstLimit()}`)
const { data, error, pending, refresh } = useApi<CardSalesData>(path)

// The grade and period the rows on screen belong to; they lag behind the props while loading.
const shown = shallowRef(props.base)
const more = shallowRef<CardSalesData | null>(null)
const expanded = ref(false)
const busy = ref(false)
const failed = ref(false)
watch(data, () => {
  shown.value = props.base
  more.value = null
  expanded.value = busy.value = failed.value = false
})

const items = computed(() => [...(data.value?.items ?? []), ...(more.value?.items ?? [])])
const total = computed(() => data.value?.total ?? 0)
const cursor = computed(() => (more.value ? more.value.nextCursor : data.value?.nextCursor ?? null))

/** Rows the next press adds, given how many are on screen now. */
const step = (first: number) =>
  Math.min(MORE_SALES, total.value - (expanded.value ? items.value.length : Math.min(items.value.length, first)))
const steps = computed(() => ({ desktop: step(FIRST_SALES.desktop), mobile: step(FIRST_SALES.mobile) }))

const section = useTemplateRef<HTMLElement>('section')
const moreArea = useTemplateRef<HTMLElement>('moreArea')
const stale = computed(() => !!error.value && !!data.value)
const loading = computed(() => props.dim || (pending.value && !!data.value))
const visibleRows = () =>
  [...section.value!.querySelectorAll<HTMLElement>('.rec tbody tr, li.sale')].filter((row) => row.offsetParent)

async function showMore() {
  if (busy.value) return
  const held = !!moreArea.value?.contains(document.activeElement)
  const before = visibleRows().length
  await loadMore()
  await nextTick()
  if (!held || (document.activeElement !== document.body && !moreArea.value?.contains(document.activeElement))) return
  // The button (or "reload" after a failure); with nothing left to load, the first of the new rows.
  const button = moreArea.value?.querySelector('button')
  if (button) moveFocus(button)
  else moveFocus(visibleRows()[before])
}

async function loadMore() {
  const mobile = window.matchMedia('(max-width: 899.98px)').matches
  const visible = expanded.value
    ? items.value.length
    : Math.min(items.value.length, mobile ? FIRST_SALES.mobile : FIRST_SALES.desktop)
  // Rows already loaded but hidden count towards this press.
  const need = Math.min(total.value, visible + MORE_SALES) - items.value.length
  if (need <= 0 || !cursor.value) {
    expanded.value = true
    return
  }
  const from = data.value
  busy.value = true
  failed.value = false
  const result = await request<CardSalesData>(`${shown.value}&limit=${need}&cursor=${encodeURIComponent(cursor.value)}`)
  if (from !== data.value) return
  busy.value = false
  if (!result.ok) {
    failed.value = true
    return
  }
  more.value = { ...result.data, items: [...(more.value?.items ?? []), ...result.data.items] }
  expanded.value = true
}

const symbol = computed(() => CURRENCY_SYMBOLS[currency.value])
const rate = computed(() => (currency.value === 'jpy' ? null : site.value.rates?.[currency.value === 'twd' ? 'TWD' : 'USD']?.rate ?? null))
const converted = (jpy: number) => (rate.value ? `${symbol.value}${formatNumber(convertJpy(jpy, rate.value))}` : null)
const { t } = useI18n()
const soldDate = (sale: Sale) =>
  sale.soldOnApprox ? t('common.approxDate', { date: fullDate(sale.soldOn) }) : fullDate(sale.soldOn)
const alive = (sale: Sale) => sale.linkStatus !== 'dead' && isWebUrl(sale.url)
</script>

<template>
  <section ref="section" class="sec" :class="{ dim: loading }">
    <slot :total="data && !stale ? total : null" />
    <ErrorState v-if="error" :title="$t('states.errorTitle')" @retry="refresh" />
    <LoadingRows v-if="!data && !error" />
    <div v-if="data" :class="{ dim: stale && !loading }">
      <div class="dsk">
        <table class="t rec">
          <thead>
            <tr>
              <th scope="col" style="width:15%">{{ $t('detail.colDate') }}</th>
              <th scope="col" class="r" style="width:15%">{{ $t('detail.colPrice') }}</th>
              <th v-if="rate" scope="col" class="r" style="width:14%">{{ $t(`detail.approxHeader.${currency}`) }}</th>
              <th scope="col" class="mark">{{ $t('detail.colMark') }}</th>
              <th scope="col" style="width:16%">{{ $t('detail.colPlatform') }}</th>
              <th scope="col" style="width:20%">{{ $t('detail.colLink') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="({ sale, outlier }, i) in items" :key="sale.id" :class="{ extra: !expanded && i >= FIRST_SALES.desktop }">
              <td class="nw">{{ soldDate(sale) }}</td>
              <td class="r"><span class="yen">{{ formatYen(sale.priceJpy) }}</span></td>
              <td v-if="rate" class="r nw">{{ converted(sale.priceJpy) }}</td>
              <td class="mark">
                <span v-if="outlier" class="tag warn"><AppIcon name="warn" small />{{ $t(outlier === 'high' ? 'states.outlierHigh' : 'states.outlierLow') }}</span>
              </td>
              <td><span :lang="kanaLang(sale.platform.name)">{{ sale.platform.name }}</span></td>
              <td>
                <a v-if="alive(sale)" class="out" :href="sale.url" target="_blank" rel="noopener noreferrer">{{ $t('detail.viewOriginal') }}<AppIcon name="external" /></a>
                <span v-else class="dead"><AppIcon name="dead" />{{ $t('states.deadLink') }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <ul class="mob-only">
        <li v-for="({ sale, outlier }, i) in items" :key="sale.id" class="sale" :class="{ extra: !expanded && i >= FIRST_SALES.mobile }">
          <span class="yen">{{ formatYen(sale.priceJpy) }}</span>
          <span class="sub">{{ soldDate(sale) }} <span :lang="kanaLang(sale.platform.name)">{{ sale.platform.name }}</span></span>
          <span class="sub">{{ rate ? `${$t('common.approx')} ${converted(sale.priceJpy)}` : '' }}</span>
          <a v-if="alive(sale)" class="out" :href="sale.url" target="_blank" rel="noopener noreferrer">{{ $t('detail.viewOriginal') }}<AppIcon name="external" /></a>
          <span v-else class="dead"><AppIcon name="dead" />{{ $t('states.deadLink') }}</span>
          <span v-if="outlier" class="tg"><span class="tag warn"><AppIcon name="warn" small />{{ $t(outlier === 'high' ? 'states.outlierHigh' : 'states.outlierLow') }}</span></span>
        </li>
      </ul>
      <!-- aria-disabled, not disabled: a disabled button drops the focus. -->
      <div v-if="!stale" ref="moreArea">
        <ErrorState v-if="failed" :title="$t('states.errorTitle')" @retry="showMore" />
        <p v-else-if="steps.mobile > 0" class="more-p" :class="{ 'mob-only': steps.desktop <= 0 }">
          <button type="button" class="btn" :aria-disabled="busy" @click="showMore">
            <span class="mob-only">{{ $t('detail.showMore', { count: steps.mobile }, steps.mobile) }}</span>
            <span class="dsk-i">{{ $t('detail.showMore', { count: steps.desktop }, steps.desktop) }}</span>
          </button>
        </p>
      </div>
      <p class="note">
        <Clauses :text="$t('detail.outlierNote')" />{{ $i18n.locale === 'en' ? ' ' : '' }}<Clauses :text="$t('detail.recordKept')" />
      </p>
    </div>
  </section>
</template>
