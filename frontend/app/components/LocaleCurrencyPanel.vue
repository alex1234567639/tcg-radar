<script setup lang="ts">
import type { Currency } from '~/composables/useCurrency'

const LANGUAGES = [
  { code: 'zh-TW', label: '繁體中文', lang: 'zh-Hant' },
  { code: 'ja', label: '日本語', lang: 'ja' },
  { code: 'en', label: 'English', lang: 'en' },
] as const
const CURRENCIES: readonly Currency[] = ['twd', 'usd', 'jpy']

const { locale, setLocale } = useI18n()
const { currency } = useCurrency()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const place = ref<Record<string, string>>({})
let opener: HTMLElement | null = null

/** `anchor` is the button that gets focus back; on desktop the panel hangs below it. */
function open(anchor: HTMLElement) {
  opener = anchor
  const box = anchor.getBoundingClientRect()
  place.value = {
    '--top': `${box.bottom + 6}px`,
    '--right': `${Math.max(8, document.documentElement.clientWidth - box.right)}px`,
  }
  dialog.value?.showModal()
}
const close = () => dialog.value?.close()
defineExpose({ open, close })

// A click on the backdrop has the dialog itself as its target.
const onClick = (event: MouseEvent) => event.target === dialog.value && close()
</script>

<template>
  <dialog
    ref="dialog"
    class="panel"
    :style="place"
    :aria-label="$t('nav.languageCurrency')"
    @close="opener?.focus()"
    @click="onClick"
  >
    <div class="panel-in">
      <div class="panel-hd">
        <strong>{{ $t('nav.languageCurrency') }}</strong>
        <button type="button" class="tb icon" :aria-label="$t('common.a11y.close')" @click="close">
          <AppIcon name="close" />
        </button>
      </div>
      <h3>{{ $t('nav.language') }}</h3>
      <div class="opt" role="group" :aria-label="$t('nav.language')">
        <button
          v-for="item in LANGUAGES"
          :key="item.code"
          type="button"
          :lang="item.lang"
          :aria-pressed="locale === item.code"
          @click="setLocale(item.code)"
        >
          {{ item.label }}<AppIcon v-if="locale === item.code" name="check" />
        </button>
      </div>
      <h3>{{ $t('nav.displayCurrency') }}</h3>
      <div class="opt" role="group" :aria-label="$t('nav.displayCurrency')">
        <button
          v-for="item in CURRENCIES"
          :key="item"
          type="button"
          :aria-pressed="currency === item"
          @click="currency = item"
        >
          {{ $t(`common.currency.${item}`) }}<AppIcon v-if="currency === item" name="check" />
        </button>
      </div>
    </div>
  </dialog>
</template>
