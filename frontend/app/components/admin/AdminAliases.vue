<script setup lang="ts">
// Nicknames as removable chips. Enter adds one; it never sends the form around it.
const props = defineProps<{ id: string, describedby?: string, invalid?: boolean }>()
const aliases = defineModel<string[]>({ required: true })
const text = defineModel<string>('text', { required: true })
const list = useTemplateRef<HTMLElement>('list')

function add() {
  aliases.value = addAliases(aliases.value, text.value)
  text.value = ''
  document.getElementById(props.id)?.focus()
}
async function remove(at: number) {
  aliases.value = aliases.value.filter((_, i) => i !== at)
  await nextTick()
  const buttons = list.value?.querySelectorAll('button')
  moveFocus(buttons?.[Math.min(at, buttons.length - 1)] ?? document.getElementById(props.id))
}
function onEnter(event: KeyboardEvent) {
  if (!event.isComposing) add()
}
</script>

<template>
  <div class="ad-alias">
    <ul v-if="aliases.length" ref="list" class="chips">
      <li v-for="(alias, i) in aliases" :key="alias">
        <button type="button" class="chip" @click="remove(i)"><span>{{ alias }}</span><AppIcon name="close" small /><span class="vh">，移除這個俗稱</span></button>
      </li>
    </ul>
    <div class="ad-line2">
      <input :id="id" v-model="text" class="ad-i" type="text" autocomplete="off" :aria-describedby="describedby" :aria-invalid="invalid" @keydown.enter.prevent="onEnter">
      <button type="button" class="btn" :disabled="!text.trim()" @click="add">加入</button>
    </div>
  </div>
</template>
