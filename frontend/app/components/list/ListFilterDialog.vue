<script setup lang="ts">
import { serializeListQuery } from '#core/list-query.ts'
import type { ListQuery } from '#core/list-query.ts'
import type { CardCountData } from '~/types/api'

// Narrow layouts: the choices are a draft until "show n results" is pressed.
const emit = defineEmits<{ apply: [query: ListQuery] }>()
const request = useApiClient()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const draft = ref<ListQuery | null>(null)
const total = ref<number | null>(null)
const invalid = ref(false)
let anchor: HTMLElement | null = null
// Only the answer to the newest draft may be shown.
let latest = 0

async function count() {
  const mine = ++latest
  total.value = null
  if (!draft.value) return
  const search = serializeListQuery({ ...draft.value, page: 1 })
  const result = await request<CardCountData>(`/cards/count${search ? `?${search}` : ''}`)
  if (mine === latest && result.ok) total.value = result.data.total
}

async function open(query: ListQuery, from: HTMLElement) {
  anchor = from
  invalid.value = false
  draft.value = { ...query }
  count()
  await nextTick()
  dialog.value?.showModal()
}
const close = () => dialog.value?.close()

function change(patch: Partial<ListFilterState>) {
  if (!draft.value) return
  draft.value = { ...draft.value, ...patch }
  count()
}

function apply() {
  if (!draft.value || invalid.value) return
  emit('apply', { ...draft.value, page: 1 })
  close()
}

function closed() {
  latest++
  draft.value = null
  anchor?.focus()
}

onMounted(() => {
  // The wide layout has the rail instead.
  const wide = window.matchMedia('(min-width: 1100px)')
  const onChange = () => wide.matches && close()
  wide.addEventListener('change', onChange)
  onBeforeUnmount(() => wide.removeEventListener('change', onChange))
})

defineExpose({ open, close })
</script>

<template>
  <dialog ref="dialog" class="screen filters" :aria-label="$t('list.filter')" @close="closed">
    <div v-if="draft" class="filters-in">
      <div class="filters-hd">
        <strong>{{ $t('list.filter') }}</strong>
        <button type="button" class="tb icon" :aria-label="$t('list.closeFilter')" autofocus @click="close">
          <AppIcon name="close" />
        </button>
      </div>
      <ListFilters :filters="draft" @change="change" @invalid="invalid = $event" />
      <div class="filters-acts">
        <button type="button" class="btn" @click="change(NO_FILTERS)">{{ $t('list.clear') }}</button>
        <button type="button" class="btn pri" :disabled="invalid" @click="apply">
          {{ total === null ? $t('list.applyUnknown') : $t('list.applyResults', { count: total }, total) }}
        </button>
      </div>
    </div>
  </dialog>
</template>
