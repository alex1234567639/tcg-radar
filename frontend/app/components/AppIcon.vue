<script setup lang="ts">
const paths = {
  search: 'M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0M12.2 12.2 16 16',
  globe: 'M2.5 9a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0M2.5 9h13M9 2.5c4 4 4 9 0 13M9 2.5c-4 4-4 9 0 13',
  menu: 'M2.5 5h13M2.5 9h13M2.5 13h13',
  close: 'M4.5 4.5l9 9M13.5 4.5l-9 9',
  check: 'M3.5 9.5 7 13l7.5-8',
  left: 'M11 4 6 9l5 5',
  right: 'M7 4l5 5-5 5',
  down: 'M5 7l4 4 4-4',
  filter: 'M2 5h14M5 9h8M7.5 13h3',
  warn: 'M9 2.5 16 15H2zM9 7.5v3.5M9 13v.01',
  dead: 'M7 11.5 5.7 12.8a2.6 2.6 0 0 1-3.6-3.6L4.5 6.8M11 6.5l1.3-1.3a2.6 2.6 0 0 1 3.6 3.6L13.5 11.2M6.5 2.5v2M2.8 5h1.7M11.5 15.5v-2M15.2 13h-1.7',
  external: 'M10 3h5v5M15 3 8 10M13 11v4H3V5h4',
}
defineProps<{ name: keyof typeof paths, small?: boolean }>()
</script>

<template>
  <svg class="ic" :class="{ s: small }" viewBox="0 0 18 18" aria-hidden="true"><path :d="paths[name]" /></svg>
</template>
