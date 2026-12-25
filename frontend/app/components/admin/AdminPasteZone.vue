<script setup lang="ts">
import { readPaste } from '#core/paste-listings.ts'
import type { PasteResult } from '#core/paste-listings.ts'

// Takes ⌘V anywhere on the page. What was copied is read here and dropped: it is never put into the
// page, sent, or stored.
defineProps<{ compact: boolean }>()
const emit = defineEmits<{ read: [result: PasteResult], refuse: [text: string] }>()
const box = useTemplateRef<HTMLTextAreaElement>('box')

const NOT_A_PAGE = '到平台的搜尋結果頁，在網頁上按 ⌘A 全選、⌘C 複製，再回來按 ⌘V。'
const REFUSED = {
  empty: `剪貼簿裡沒有文字。${NOT_A_PAGE}`,
  address: `這是網址，不是網頁內容。系統不會連到平台去讀。${NOT_A_PAGE}`,
  text: `這是純文字，少了每件商品的連結，認不出是哪一筆。${NOT_A_PAGE}從記事本或純文字軟體轉貼也會掉連結。`,
}
const PROBLEM: Record<NonNullable<PasteResult['problem']>, string> = {
  EMPTY: REFUSED.empty,
  NO_LINKS: `貼上的內容裡沒有連結，認不出是哪些商品。${NOT_A_PAGE}`,
  UNKNOWN_SITE: '這不是 Mercari、Yahoo 拍賣、Yahoo!フリマ或 SNKRDUNK 的商品清單，沒有加進來。',
}

function read(data: DataTransfer) {
  const html = data.getData('text/html')
  const kind = plainTextKind(data.getData('text/plain'))
  // Copying a link gives HTML too, but with nothing in it besides the address.
  if (!html || kind === 'address') return emit('refuse', REFUSED[kind])
  // A document of its own that belongs to no window: its scripts do not run and nothing in it is loaded.
  const page = new DOMParser().parseFromString(html, 'text/html')
  const result = readPaste(pasteTokens(page.body), { now: new Date() })
  if (result.problem) emit('refuse', PROBLEM[result.problem])
  else if (!result.listings.length && result.onSale) emit('refuse', `這頁讀到的 ${result.onSale} 筆都還在賣，沒有列入。把搜尋結果篩選成已售出再複製。`)
  else if (!result.listings.length) emit('refuse', `找到商品連結，但讀不出任何一筆的標題${result.unreadable ? `（${result.unreadable} 筆）` : ''}。確認複製的是搜尋結果頁，不是單一商品頁。`)
  else emit('read', result)
}

/** Boxes of other fields keep their own paste. */
const typing = (target: EventTarget | null) => target instanceof HTMLElement && target !== box.value
  && (target.isContentEditable || target.matches('textarea, select, input:not([type=checkbox], [type=radio])'))
function onPaste(event: ClipboardEvent) {
  if (typing(event.target) || !event.clipboardData) return
  event.preventDefault()
  read(event.clipboardData)
}
// Safari fires `paste` outside a text box only when this one is cancelled.
const onBefore = (event: Event) => {
  if (!typing(event.target)) event.preventDefault()
}
const empty = () => (box.value!.value = '')
onMounted(() => {
  document.addEventListener('paste', onPaste)
  document.addEventListener('beforepaste', onBefore)
  box.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  document.removeEventListener('paste', onPaste)
  document.removeEventListener('beforepaste', onBefore)
})
defineExpose({ focus: () => box.value?.focus() })
</script>

<template>
  <section class="ad-zone" :class="{ compact }" aria-label="貼上">
    <!-- Only there to be pasted into; whatever is typed goes away. -->
    <textarea ref="box" class="ad-i" rows="1" :placeholder="compact ? '按 ⌘V 貼下一頁' : '按 ⌘V 貼上'" aria-label="貼上複製的網頁" aria-describedby="ad-zone-how" spellcheck="false" autocomplete="off" @input="empty" />
    <component :is="compact ? 'details' : 'div'" id="ad-zone-how" :class="compact ? 'ad-det' : undefined">
      <summary v-if="compact">怎麼複製<AppIcon name="down" small /></summary>
      <ol class="ad-steps">
        <li>在電腦瀏覽器打開 Mercari、Yahoo 拍賣或 SNKRDUNK 的搜尋結果，篩選成已售出。Yahoo 拍賣的落札相場裡混著 Yahoo!フリマ 的商品，會一起讀到、分開記錄。</li>
        <li>在那一頁按 <kbd>⌘A</kbd> 全選、<kbd>⌘C</kbd> 複製。</li>
        <li>回到這裡按 <kbd>⌘V</kbd>，點在哪裡都可以。有好幾頁就一頁一頁貼，重複的會自動合併。</li>
      </ol>
      <p class="sub">不能只貼網址：系統不會連到平台，只讀你複製的內容。整頁內容只在這個瀏覽器裡解析，不會上傳或存下來。Windows 用 Ctrl 代替 ⌘。</p>
    </component>
  </section>
</template>
