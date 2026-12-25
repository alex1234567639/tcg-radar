<script setup lang="ts">
// Asks before something that reaches further than the card on screen. Esc and the first button mean no.
defineProps<{ title: string, yes: string }>()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
let settle: ((sure: boolean) => void) | null = null

function ask(): Promise<boolean> {
  dialog.value!.returnValue = ''
  dialog.value!.showModal()
  return new Promise((resolve) => (settle = resolve))
}
defineExpose({ ask })
</script>

<template>
  <dialog ref="dialog" class="ad-dlg" aria-labelledby="ad-dlg-title" @close="settle?.(dialog?.returnValue === 'yes')">
    <h2 id="ad-dlg-title">{{ title }}</h2>
    <div class="ad-dlg-in"><slot /></div>
    <div class="ad-btns">
      <button type="button" class="btn" autofocus @click="dialog?.close()">取消</button>
      <button type="button" class="btn pri" @click="dialog?.close('yes')">{{ yes }}</button>
    </div>
  </dialog>
</template>
