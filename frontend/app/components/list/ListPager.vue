<script setup lang="ts">
const props = defineProps<{ page: number, pageCount: number, link: (page: number) => string }>()
const emit = defineEmits<{ turn: [] }>()
const items = computed(() => pagerItems(props.page, props.pageCount))

function turn(event: MouseEvent) {
  // A click that opens another tab leaves this page where it is.
  if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) emit('turn')
}
</script>

<template>
  <nav v-if="pageCount > 1" :aria-label="$t('list.pagination')">
    <div class="pgr dsk-flex">
      <NuxtLink v-if="page > 1" :to="link(page - 1)" :aria-label="$t('list.prevPage')" :aria-current="undefined" @click="turn">
        <AppIcon name="left" />
      </NuxtLink>
      <span v-else class="off" aria-hidden="true"><AppIcon name="left" /></span>
      <template v-for="(n, i) in items" :key="n ?? `gap-${i}`">
        <span v-if="n === null" class="gap">…</span>
        <NuxtLink
          v-else :to="link(n)" :aria-current="n === page ? 'page' : undefined"
          :aria-label="$t('list.pageNumber', { current: n })" @click="turn"
        >{{ n }}</NuxtLink>
      </template>
      <NuxtLink v-if="page < pageCount" :to="link(page + 1)" :aria-label="$t('list.nextPage')" :aria-current="undefined" @click="turn">
        <AppIcon name="right" />
      </NuxtLink>
      <span v-else class="off" aria-hidden="true"><AppIcon name="right" /></span>
    </div>
    <div class="mpgr mob-only">
      <NuxtLink v-if="page > 1" class="btn" :to="link(page - 1)" :aria-current="undefined" @click="turn">{{ $t('list.prevPage') }}</NuxtLink>
      <span v-else class="btn off" aria-disabled="true">{{ $t('list.prevPage') }}</span>
      <span>{{ $t('list.pageOf', { current: page, total: pageCount }) }}</span>
      <NuxtLink v-if="page < pageCount" class="btn" :to="link(page + 1)" :aria-current="undefined" @click="turn">{{ $t('list.nextPage') }}</NuxtLink>
      <span v-else class="btn off" aria-disabled="true">{{ $t('list.nextPage') }}</span>
    </div>
  </nav>
</template>
