<script setup lang="ts">
import { formatGradeToken, gradeColumns, parseListQuery, serializeListQuery } from '#core/list-query.ts'
import type { ListQuery, ListSort } from '#core/list-query.ts'
import type { CardListData } from '~/types/api'

const { t } = useI18n()
useFocusOnArrival().claim()
const route = useRoute()
const listLink = useListLink()

// The URL is the only state. Anything the parser drops is simply not applied.
const query = computed(() => parseListQuery(searchOf(route.fullPath)).query)
const path = computed(() => {
  const search = serializeListQuery(query.value)
  return `/cards${search ? `?${search}` : ''}`
})

useSeoMeta({ title: () => t('list.title'), description: () => t('meta.description') })

// The newest requested query: a second change made before the route has moved builds on the first.
const wanted = shallowRef(query.value)
watch(query, (value) => (wanted.value = value))
function go(next: ListQuery) {
  wanted.value = next
  return navigateTo(listLink(next))
}
const change = (patch: Partial<ListQuery>) => go({ ...wanted.value, ...patch, page: 1 })

const { data, meta, error, pending, refresh } = await useApi<CardListData>(path)

// A page past the end (old link, data removed) goes to the last page.
const beyond = computed(() => {
  if (pending.value || error.value || !data.value || data.value.page !== query.value.page) return null
  return pageBeyondEnd(data.value)
})
const toLastPage = (page: number) => navigateTo(listLink({ ...query.value, page }), { replace: true })
if (beyond.value !== null) await toLastPage(beyond.value)
onMounted(() => watch(beyond, (page) => page !== null && toLastPage(page), { immediate: true }))

const chips = computed(() => listChips(query.value))
// The keyword is not part of the filter panel.
const filterCount = computed(() => chips.value.filter((c) => c.kind !== 'keyword').length)

function chipLabel(chip: ListChip): string {
  switch (chip.kind) {
    case 'keyword': return t('search.keywordTag', { keyword: chip.value })
    case 'series': return t('list.seriesLong', { series: chip.value })
    case 'rarity': return t(`common.rarity.${chip.value}`)
    case 'company': return t(chip.value === 'PSA' ? 'list.companyPsaOnly' : 'list.companyArsOnly')
    case 'grade': {
      const label = formatGradeLabel(chip.value)
      return chip.andBelow ? t('list.andBelow', { grade: label }) : label
    }
    case 'price':
      if (chip.min === null) return t('list.priceMaxTag', { price: formatYen(chip.max!) })
      if (chip.max === null) return t('list.priceMinTag', { price: formatYen(chip.min) })
      return t('list.priceRangeTag', { min: formatYen(chip.min), max: formatYen(chip.max) })
  }
}

const chipBar = useTemplateRef<HTMLElement>('chipBar')
const heading = useTemplateRef<HTMLElement>('heading')
/** The removed tag takes the focus with it; hand it to its neighbour. */
async function removeChip(chip: ListChip, index: number) {
  await go(chip.without)
  await nextTick()
  const buttons = chipBar.value?.querySelectorAll('button')
  if (buttons?.length) buttons[Math.min(index, buttons.length - 1)]?.focus()
  else heading.value?.focus()
}
const clearAll = async () => {
  await change({ q: '', ...NO_FILTERS })
  heading.value?.focus()
}

const sortOptions = computed(() => {
  // The price sorts use the leftmost column, and say which grade that is.
  const token = data.value?.columns[0] ?? formatGradeToken(gradeColumns(query.value)[0]!)
  const grade = formatGradeLabel(token)
  return [
    { value: 'recent', label: t('list.sortRecent') },
    { value: 'price-desc', label: t('list.sortPriceDesc', { grade }) },
    { value: 'price-asc', label: t('list.sortPriceAsc', { grade }) },
    { value: 'count', label: t('list.sortCount', { days: 180 }) },
  ]
})
const setSort = (event: Event) => change({ sort: (event.target as HTMLSelectElement).value as ListSort })

const dialog = useTemplateRef('dialog')
const openFilters = (event: Event) => dialog.value?.open(query.value, event.currentTarget as HTMLElement)
watch(() => route.fullPath, () => dialog.value?.close())

const top = useTemplateRef<HTMLElement>('top')
// The pager link may not survive the page change, so the list's heading takes the focus.
function toTop() {
  top.value?.scrollIntoView({ block: 'start' })
  moveFocus(heading.value, { preventScroll: true })
}
const pageLink = (page: number) => listLink({ ...query.value, page })

const suggestedLink = computed(() =>
  data.value?.suggestedQuery ? listLink({ ...query.value, q: data.value.suggestedQuery, page: 1 }) : null)
// Nothing but the keyword: say the keyword was not found. With filters, they may be the reason.
const searchFailed = computed(() => query.value.q !== '' && filterCount.value === 0)
</script>

<template>
  <div class="wrap lay">
    <aside class="rail" :aria-label="$t('list.filter')">
      <h2 class="rail-h">{{ $t('list.filter') }}</h2>
      <ListFilters :filters="wanted" @change="change" />
    </aside>

    <div ref="top" class="list-main">
      <div class="lh">
        <div class="hd">
          <h1 ref="heading" tabindex="-1">{{ $t('list.title') }}</h1>
          <span class="sub" aria-live="polite">{{ data && !pending ? $t('list.resultCount', { count: data.total }, data.total) : '' }}</span>
          <DemoTag :show="meta?.isDemo" />
        </div>
        <div class="bar2">
          <button type="button" class="btn pri fb" aria-haspopup="dialog" @click="openFilters">
            <AppIcon name="filter" />{{ filterCount ? $t('list.filterCount', { count: filterCount }) : $t('list.filter') }}
          </button>
          <span class="sel">
            <select :aria-label="$t('list.sortLabel')" :value="wanted.sort" @change="setSort">
              <option v-for="option in sortOptions" :key="option.value" :value="option.value" :selected="option.value === wanted.sort">
                {{ option.label }}
              </option>
            </select>
            <AppIcon name="down" />
          </span>
        </div>
        <div v-if="chips.length" ref="chipBar" class="chips" role="group" :aria-label="$t('list.appliedFilters')">
          <button
            v-for="(chip, i) in chips" :key="chip.key" type="button" class="chip"
            :aria-label="$t('list.removeFilter', { name: chipLabel(chip) })" @click="removeChip(chip, i)"
          >{{ chipLabel(chip) }}<AppIcon name="close" small /></button>
          <button type="button" class="chip clr" @click="clearAll">{{ $t('list.clearAll') }}</button>
        </div>
      </div>

      <div v-if="error && !pending" class="list-error">
        <ErrorState :title="$t('states.errorTitle')" :note="$t('states.errorNote')" @retry="refresh" />
      </div>
      <LoadingRows v-if="!data && !(error && !pending)" :rows="6" />

      <div v-else-if="data" :class="{ dim: pending }" :aria-busy="pending">
        <div v-if="data.total === 0" class="state">
          <p class="msg">{{ searchFailed ? $t('search.noResultsTitle', { keyword: query.q }) : $t('states.listEmpty') }}</p>
          <p v-if="searchFailed"><Clauses :text="$t('search.noResultsBody')" /> <Clauses :text="$t('search.scopeNote')" /></p>
          <div class="acts list-acts">
            <NuxtLink v-if="suggestedLink" class="btn pri" :to="suggestedLink">
              {{ $t('search.tryNameOnly', { name: data.suggestedQuery }) }}
            </NuxtLink>
            <button v-if="!searchFailed && chips.length" type="button" class="btn" @click="clearAll">{{ $t('list.clearAll') }}</button>
            <NuxtLink class="btn" :to="listLink()" :aria-current="undefined">{{ $t('search.browseAll') }}</NuxtLink>
          </div>
        </div>
        <template v-else-if="data.items.length">
          <ListTable class="dsk" :columns="data.columns" :items="data.items" :today="meta?.today ?? null" />
          <ListCards class="mob-only" :items="data.items" :today="meta?.today ?? null" />
          <p class="note">
            <Clauses :text="$t('list.gradeNote')" /><Clauses :text="$t('list.countNote', { days: 180 })" /><Clauses :text="$t('list.columnsNote')" />
          </p>
          <ListPager :page="data.page" :page-count="data.pageCount" :link="pageLink" @turn="toTop" />
        </template>
      </div>
    </div>

    <ListFilterDialog ref="dialog" @apply="go" />
  </div>
</template>
