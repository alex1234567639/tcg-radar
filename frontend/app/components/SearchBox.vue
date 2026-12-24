<script setup lang="ts">
import { MAX_KEYWORD_LENGTH, parseListQuery, serializeListQuery } from '#core/list-query.ts'

// Suggestions (combobox/listbox, 200ms debounce, no query while composing) belong inside this component.
const props = defineProps<{
  /** hero: home; compact: desktop header and error page; overlay: the mobile header search. */
  variant: 'hero' | 'compact' | 'overlay'
  autofocus?: boolean
}>()
const emit = defineEmits<{ done: [] }>()

const route = useRoute()
const localePath = useLocalePath()
const getRouteBaseName = useRouteBaseName()
const onList = computed(() => getRouteBaseName(route) === 'cards')
const keywordFromUrl = () => (onList.value ? parseListQuery(route.fullPath.split('?')[1] ?? '').query.q : '')

const keyword = ref(keywordFromUrl())
watch(() => route.fullPath, () => (keyword.value = keywordFromUrl()))

const input = useTemplateRef<HTMLInputElement>('input')
// The hero box is too narrow for the long hint on phones; the server cannot know, so it swaps after mount.
const narrow = ref(false)
onMounted(() => {
  narrow.value = !window.matchMedia('(min-width: 900px)').matches
  if (props.autofocus) input.value?.focus()
})

async function submit() {
  // On the list page a new keyword keeps the filters and goes back to page 1; elsewhere there are none.
  const base = parseListQuery(onList.value ? route.fullPath.split('?')[1] ?? '' : '').query
  const search = serializeListQuery({ ...base, q: keyword.value, page: 1 })
  emit('done')
  await navigateTo(`${localePath('/cards')}${search ? `?${search}` : ''}`)
}
</script>

<template>
  <form class="search" :class="{ sm: variant !== 'hero' }" role="search" @submit.prevent="submit">
    <input
      ref="input"
      v-model="keyword"
      type="search"
      name="q"
      autocomplete="off"
      enterkeyhint="search"
      :maxlength="MAX_KEYWORD_LENGTH"
      :aria-label="$t('states.searchCard')"
      :placeholder="$t(variant !== 'hero' ? 'search.placeholder' : narrow ? 'home.searchPlaceholderShort' : 'home.searchPlaceholder')"
    >
    <button type="submit" :aria-label="variant === 'hero' ? undefined : $t('home.searchButton')">
      <AppIcon name="search" />
      <template v-if="variant === 'hero'">{{ $t('home.searchButton') }}</template>
    </button>
  </form>
</template>
