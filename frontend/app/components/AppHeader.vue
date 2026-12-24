<script setup lang="ts">
const LANGUAGE_SHORT: Record<string, string> = { 'zh-TW': '繁中', ja: '日本語', en: 'EN' }

const { locale } = useI18n()
const { currency } = useCurrency()
const route = useRoute()
const localePath = useLocalePath()
const getRouteBaseName = useRouteBaseName()

const page = computed(() => String(getRouteBaseName(route) ?? ''))
const isHome = computed(() => page.value === 'index')
const nav = computed(() => [
  { to: localePath('/'), label: 'nav.home', current: isHome.value },
  { to: localePath('/cards'), label: 'nav.cardList', current: page.value.startsWith('cards') },
])
const shortLanguage = computed(() => LANGUAGE_SHORT[locale.value] ?? locale.value)
const symbol = computed(() => CURRENCY_SYMBOLS[currency.value])

const panel = useTemplateRef('panel')
const menu = useTemplateRef<HTMLDialogElement>('menu')
const menuButton = useTemplateRef<HTMLButtonElement>('menuButton')
const searchButton = useTemplateRef<HTMLButtonElement>('searchButton')
const searchDialog = useTemplateRef<HTMLDialogElement>('searchDialog')
const searching = ref(false)

const openPanel = (event: Event) => panel.value?.open(event.currentTarget as HTMLElement)
const openMenu = () => menu.value?.showModal()
const closeMenu = () => menu.value?.close()

async function openSearch() {
  searching.value = true
  searchDialog.value?.showModal()
  // The box is rendered only now; focus it once it exists.
  await nextTick()
  searchDialog.value?.querySelector('input')?.focus()
}
const closeSearch = () => searchDialog.value?.close()
function onSearchClosed() {
  searching.value = false
  searchButton.value?.focus()
}

watch(() => page.value, () => {
  closeMenu()
  closeSearch()
})
function closeLayers() {
  panel.value?.close()
  closeMenu()
  closeSearch()
}
onMounted(() => {
  // The mobile layers have no place on the desktop layout.
  const desktop = window.matchMedia('(min-width: 900px)')
  const onChange = () => desktop.matches && closeLayers()
  desktop.addEventListener('change', onChange)
  window.addEventListener('popstate', closeLayers)
  onBeforeUnmount(() => {
    desktop.removeEventListener('change', onChange)
    window.removeEventListener('popstate', closeLayers)
  })
})
</script>

<template>
  <header class="top">
    <div class="wrap">
      <NuxtLink class="brand" :to="localePath('/')"><BrandMark />{{ $t('common.brand') }}</NuxtLink>
      <nav class="nav" :aria-label="$t('nav.main')">
        <NuxtLink v-for="item in nav" :key="item.label" :to="item.to" :aria-current="item.current ? 'page' : undefined">
          {{ $t(item.label) }}
        </NuxtLink>
      </nav>
      <template v-if="!isHome">
        <SearchBox variant="compact" class="top-search" />
        <button ref="searchButton" type="button" class="tb icon mob-only" :aria-label="$t('nav.openSearch')" aria-haspopup="dialog" @click="openSearch">
          <AppIcon name="search" />
        </button>
      </template>
      <button type="button" class="tb" :aria-label="`${$t('nav.languageCurrency')}：${shortLanguage} / ${symbol}`" aria-haspopup="dialog" @click="openPanel">
        <AppIcon name="globe" />
        <span>{{ shortLanguage }}<span class="cur"> / {{ symbol }}</span></span>
      </button>
      <button ref="menuButton" type="button" class="tb icon mob-only" :aria-label="$t('nav.openMenu')" aria-haspopup="dialog" @click="openMenu">
        <AppIcon name="menu" />
      </button>
    </div>

    <dialog ref="menu" class="screen" :aria-label="$t('common.a11y.menu')" @close="menuButton?.focus()">
      <div class="top">
        <div class="wrap">
          <NuxtLink class="brand" :to="localePath('/')" @click="closeMenu"><BrandMark />{{ $t('common.brand') }}</NuxtLink>
          <button type="button" class="tb icon" :aria-label="$t('nav.closeMenu')" autofocus @click="closeMenu">
            <AppIcon name="close" />
          </button>
        </div>
      </div>
      <nav class="mm wrap" :aria-label="$t('nav.main')">
        <NuxtLink v-for="item in nav" :key="item.label" :to="item.to" :aria-current="item.current ? 'page' : undefined" @click="closeMenu">
          {{ $t(item.label) }}
        </NuxtLink>
        <button type="button" aria-haspopup="dialog" @click="openPanel">
          {{ $t('nav.languageCurrency') }}<span class="sub">{{ shortLanguage }} / {{ symbol }}</span>
        </button>
      </nav>
    </dialog>

    <dialog ref="searchDialog" class="screen" :aria-label="$t('nav.openSearch')" @close="onSearchClosed">
      <div class="top">
        <div class="wrap">
          <SearchBox v-if="searching" variant="overlay" class="grow" @done="closeSearch" />
          <button type="button" class="tb plain" @click="closeSearch">{{ $t('search.cancel') }}</button>
        </div>
      </div>
    </dialog>

    <LocaleCurrencyPanel ref="panel" />
  </header>
</template>
