<script setup lang="ts">
// Opens a tab of its own: the check result, the half-filled sale or the review stays where it is.
const props = defineProps<{ number: string | null, rarity?: 'relief' | 'holographic' | null }>()
const known = computed(() => (props.number ? readCardNumber(props.number) : null))
</script>

<template>
  <a class="lnk ad-tap" :href="newCardLink(number, rarity)" target="_blank" rel="noopener">{{ known ? `新增 ${known}${rarity ? ` ${RARITY_TEXT[rarity]}` : ' '}這張卡` : '新增這張卡' }}<AppIcon name="external" small /><span class="vh">（新分頁）</span></a>
</template>
