<script setup lang="ts">
import type { CardImportRecord } from '~/types/api'

const STEP = 100
// The server lists at most this many.
const LIMIT = 1000
const props = defineProps<{ record: CardImportRecord }>()
const shown = ref(STEP)
watch(() => props.record, () => (shown.value = STEP))
const changes = computed(() => props.record.changes)
</script>

<template>
  <section v-if="changes.length">
    <h2 class="ad-h2">{{ record.dryRun ? '會改掉的內容' : '改掉的內容' }} <span class="sub"><template v-if="changes.length >= LIMIT">只列出前 {{ formatNumber(LIMIT) }} 處</template><template v-else>{{ changes.length }} 處</template>。只列目錄裡原本就有的卡；新加入同卡號的另一種稀有度時，原本那張的「其他稀有度」也會改成「還有別種」。</span></h2>
    <table class="t ad-t ad-diff">
      <thead><tr><th scope="col" class="r">行</th><th scope="col">卡片</th><th scope="col">欄位</th><th scope="col">原本</th><th scope="col">改成</th></tr></thead>
      <tbody>
        <tr v-for="(c, i) in changes.slice(0, shown)" :key="i">
          <td class="r ad-line"><span class="ad-k">行 </span>{{ c.line }}</td>
          <td class="nw">{{ c.cardNumber }} <b>{{ RARITY_TEXT[c.rarity] }}</b></td>
          <td class="nw">{{ FIELD_TEXT[c.field] ?? c.field }}</td>
          <td class="ad-was"><span class="ad-k">原本 </span><span :class="{ none: !c.from }">{{ cardValueText(c.field, c.from) }}</span></td>
          <td class="ad-now"><span class="ad-k">改成 </span><b>{{ cardValueText(c.field, c.to) }}</b></td>
        </tr>
      </tbody>
    </table>
    <button v-if="shown < changes.length" type="button" class="btn ad-more" @click="shown += STEP">
      再顯示 {{ Math.min(STEP, changes.length - shown) }} 處，還有 {{ changes.length - shown }} 處
    </button>
  </section>
</template>
