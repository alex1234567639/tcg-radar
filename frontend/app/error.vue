<script setup lang="ts">
import type { NuxtError } from '#app'

const props = defineProps<{ error: NuxtError }>()
const { t } = useI18n()
const route = useRoute()
const localePath = useLocalePath()
const listLink = useListLink()
const head = useLocaleHead({ seo: false })

const kind = computed(() => {
  if (props.error.statusCode !== 404) return 'server'
  return /\/cards\/[^/]+$/.test(route.path) ? 'card' : 'page'
})
const title = computed(() => t({ card: 'states.notFoundTitle', page: 'states.pageNotFoundTitle', server: 'states.serverErrorTitle' }[kind.value]))
const note = computed(() => t({ card: 'states.notFoundNote', page: 'states.pageNotFoundNote', server: 'states.errorApi' }[kind.value]))

useHead(() => ({
  htmlAttrs: head.value.htmlAttrs,
  title: `${title.value}｜${t('common.brand')}`,
  meta: [{ name: 'robots', content: 'noindex' }],
}))

// Leaving the error page has to clear the error first.
const leave = (to: string) => clearError({ redirect: to })
</script>

<template>
  <div class="app">
    <DemoBanner />
    <header class="top">
      <div class="wrap">
        <a class="brand" :href="localePath('/')" @click.prevent="leave(localePath('/'))"><BrandMark />{{ $t('common.brand') }}</a>
      </div>
    </header>
    <main class="wrap errpage">
      <h1>{{ title }}</h1>
      <p>{{ note }}</p>
      <form class="search sm" role="search" :action="localePath('/cards')" method="get">
        <input type="search" name="q" :aria-label="$t('states.searchCard')" :placeholder="$t('search.placeholder')">
        <button type="submit" :aria-label="$t('home.searchButton')"><AppIcon name="search" /></button>
      </form>
      <p><a class="btn" :href="listLink()" @click.prevent="leave(listLink())">{{ $t('search.browseAll') }}</a></p>
    </main>
    <AppFooter />
  </div>
</template>
