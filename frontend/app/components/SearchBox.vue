<script setup lang="ts">
import { MAX_KEYWORD_LENGTH, parseListQuery, serializeListQuery } from '#core/list-query.ts'
import { isLongEnoughToSuggest } from '#core/search.ts'

const props = defineProps<{
  /** hero: home; compact: desktop header and error page; overlay: the mobile header search. */
  variant: 'hero' | 'compact' | 'overlay'
  autofocus?: boolean
}>()
const emit = defineEmits<{ done: [] }>()

const route = useRoute()
const localePath = useLocalePath()
const arrival = useFocusOnArrival()
const getRouteBaseName = useRouteBaseName()
const onList = computed(() => getRouteBaseName(route) === 'cards')
const keywordFromUrl = () => (onList.value ? parseListQuery(searchOf(route.fullPath)).query.q : '')

const keyword = ref(keywordFromUrl())
const open = ref(false)
/** Index into the options; the last one is "all results". -1: the text box itself. */
const active = ref(-1)
const { result, ask, cancel, reset } = useSuggestions()

const trimmed = computed(() => keyword.value.trim())
const items = computed(() => result.value?.data.items ?? [])
const expanded = computed(() => open.value && result.value !== null && isLongEnoughToSuggest(trimmed.value))
const optionCount = computed(() => (expanded.value ? items.value.length + 1 : 0))
const id = useId()
const optionId = (i: number) => `${id}-option-${i}`
const cardPath = (cardId: string) => localePath(`/cards/${cardId}`)

// On the list page a new keyword keeps the filters and goes back to page 1; elsewhere there are none.
const resultsLink = computed(() => {
  const base = parseListQuery(onList.value ? searchOf(route.fullPath) : '').query
  const search = serializeListQuery({ ...base, q: keyword.value, page: 1 })
  return `${localePath('/cards')}${search ? `?${search}` : ''}`
})

function close() {
  open.value = false
  active.value = -1
  cancel()
}
watch(() => route.fullPath, () => {
  close()
  reset()
  keyword.value = keywordFromUrl()
})
watch(result, () => (active.value = -1))

function type(event: Event) {
  const value = (event.target as HTMLInputElement).value
  keyword.value = value
  active.value = -1
  // While kana or Chinese is being composed the text is not what the visitor means yet. Some phone
  // keyboards also compose plain letters, so those are not held back.
  if ((event as InputEvent).isComposing && /[^\u0000-\u024F]/.test(value)) return cancel()
  open.value = true
  ask(value)
}
function composed(event: CompositionEvent) {
  const value = (event.target as HTMLInputElement).value
  keyword.value = value
  open.value = true
  ask(value)
}

const input = useTemplateRef<HTMLInputElement>('input')
const list = useTemplateRef<HTMLElement>('list')

async function move(step: 1 | -1) {
  if (!open.value) {
    open.value = true
    if (result.value?.keyword !== trimmed.value) ask(keyword.value)
    return
  }
  if (!optionCount.value) return
  // One stop more than there are options: the text box.
  const stops = optionCount.value + 1
  active.value = (active.value + 1 + step + stops) % stops - 1
  await nextTick()
  if (active.value >= 0) list.value?.querySelector(`#${CSS.escape(optionId(active.value))}`)?.scrollIntoView({ block: 'nearest' })
}

/** The new page takes the focus: the box may be gone with the old one. */
function leaveFor(path: string) {
  close()
  emit('done')
  arrival.request(path, 'main h1')
}
async function go(path: string) {
  leaveFor(path)
  await navigateTo(path)
}
const submit = () => go(resultsLink.value)

function keydown(event: KeyboardEvent) {
  // Keys that belong to the input method (Enter to accept, arrows to choose) are left to it.
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    move(event.key === 'ArrowDown' ? 1 : -1)
  } else if (event.key === 'Enter' && expanded.value && active.value >= 0) {
    event.preventDefault()
    const item = items.value[active.value]
    go(item ? cardPath(item.card.id) : resultsLink.value)
  } else if (event.key === 'Escape' && expanded.value && props.variant !== 'overlay') {
    // The first Escape closes the list and keeps the text; the overlay is closed by its dialog.
    event.preventDefault()
    close()
  }
}

/** Following a link in the list: NuxtLink navigates; a modified click leaves this page as it is. */
function follow(event: MouseEvent, path: string) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return
  leaveFor(path)
}
function focusout(event: FocusEvent) {
  // The full-screen layer stays open when the phone keyboard is put away.
  if (props.variant === 'overlay') return
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) close()
}

// The hero box is too narrow for the long hint on phones; the server cannot know, so it swaps after mount.
const narrow = ref(false)
onMounted(() => {
  narrow.value = !window.matchMedia('(min-width: 900px)').matches
  if (props.autofocus) input.value?.focus()
  // Text typed before hydration.
  if (input.value && input.value.value !== keyword.value) keyword.value = input.value.value
})
</script>

<template>
  <form class="search" :class="[variant, { sm: variant !== 'hero' }]" role="search" @submit.prevent="submit" @focusout="focusout">
    <input
      ref="input"
      :value="keyword"
      type="search"
      name="q"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="expanded"
      :aria-controls="`${id}-list`"
      :aria-activedescendant="expanded && active >= 0 ? optionId(active) : undefined"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      enterkeyhint="search"
      :maxlength="MAX_KEYWORD_LENGTH"
      :aria-label="$t('states.searchCard')"
      :placeholder="$t(variant !== 'hero' ? 'search.placeholder' : narrow ? 'home.searchPlaceholderShort' : 'home.searchPlaceholder')"
      @input="type"
      @compositionend="composed"
      @keydown="keydown"
    >
    <button type="submit" :aria-label="variant === 'hero' ? undefined : $t('home.searchButton')">
      <AppIcon name="search" />
      <template v-if="variant === 'hero'">{{ $t('home.searchButton') }}</template>
    </button>

    <!-- mousedown.prevent keeps the focus, and so the list, while an option is clicked. -->
    <div v-show="expanded" class="sug-pop" @mousedown.prevent>
      <ul :id="`${id}-list`" ref="list" class="sug" role="listbox" :aria-label="$t('search.suggestions')">
        <template v-if="expanded">
          <li v-for="(item, i) in items" :key="item.card.id" role="presentation">
            <NuxtLink
              :id="optionId(i)" role="option" tabindex="-1" :class="{ on: active === i }" :aria-selected="active === i"
              :to="cardPath(item.card.id)" @click="follow($event, cardPath(item.card.id))"
            ><SearchOption :item="item" /></NuxtLink>
          </li>
          <li role="presentation">
            <NuxtLink
              :id="optionId(items.length)" role="option" tabindex="-1" class="all" :class="{ on: active === items.length }"
              :aria-selected="active === items.length" :aria-current="undefined" :to="resultsLink" @click="follow($event, resultsLink)"
            ><AppIcon name="search" />{{ $t('search.viewAllResults', { keyword: trimmed }) }}</NuxtLink>
          </li>
        </template>
      </ul>
    </div>
    <span class="vh" aria-live="polite">{{ expanded ? $t('search.suggestionCount', { count: items.length }, items.length) : '' }}</span>
  </form>
</template>
