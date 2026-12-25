<script setup lang="ts">
import type { CardSummary } from '~/types/api'

// The lines a new sale and an edited one share. Checking and sending are the page's.
const { form } = defineProps<{
  /** Reactive: edited in place. */
  form: SaleForm & { card: CardSummary | null }
  errorOf: (field: string) => string | null
  platforms: { id: string, name: string }[]
}>()
const site = useSiteState()
const price = computed(() => readPrice(form.price))

async function choose(card: CardSummary | null) {
  form.card = card
  form.cardId = card?.id ?? null
  await nextTick()
  document.getElementById(card ? 'f-grade' : 'f-cardId')?.focus()
}
</script>

<template>
  <AdminField v-if="form.card" label="卡片" name="cardId" group :error="errorOf('cardId')">
    <div class="ad-chosen">
      <AdminCard :card="form.card" />
      <button type="button" class="btn" @click="choose(null)">換一張</button>
    </div>
  </AdminField>
  <AdminField v-else v-slot="f" label="卡片" name="cardId" :error="errorOf('cardId')">
    <AdminCardPicker :id="f.id" :describedby="f.describedby" :invalid="f.invalid" @pick="choose" />
  </AdminField>

  <AdminField v-slot="f" label="公司與分數" name="grade" group :error="errorOf('grade')">
    <AdminGradePicker :id="f.id" v-model="form.grade" name="grade" />
  </AdminField>

  <AdminField v-slot="f" label="成交日" name="soldOn" :error="errorOf('soldOn')">
    <input :id="f.id" v-model="form.soldOn" class="ad-i date" type="date" min="1999-01-01" :max="site.today ?? undefined" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
    <slot name="date" />
  </AdminField>

  <AdminField v-slot="f" label="價格" name="priceJpy" :error="errorOf('priceJpy')">
    <span class="ad-price">
      <input :id="f.id" v-model="form.price" class="ad-i" type="text" inputmode="numeric" autocomplete="off" placeholder="198000" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
      <output :for="f.id" :class="price ? 'yen' : 'sub'">{{ price ? formatYen(price) : '日圓' }}</output>
    </span>
  </AdminField>

  <AdminField v-slot="f" label="平台" name="platformId" :error="errorOf('platformId')">
    <span class="sel">
      <select :id="f.id" v-model="form.platformId" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
        <option value="" disabled>選擇平台</option>
        <option v-for="p in platforms" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <AppIcon name="down" />
    </span>
  </AdminField>

  <AdminField v-slot="f" label="商品編號" name="listingId" :error="errorOf('listingId')">
    <input :id="f.id" v-model="form.listingId" class="ad-i" type="text" autocomplete="off" spellcheck="false" autocapitalize="off" maxlength="200" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
  </AdminField>

  <AdminField v-slot="f" label="網址" name="url" :error="errorOf('url')">
    <input :id="f.id" v-model="form.url" class="ad-i" type="url" autocomplete="off" spellcheck="false" maxlength="2000" placeholder="https://" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
    <slot name="link" />
  </AdminField>

  <AdminField v-slot="f" label="原標題" name="title" optional :error="errorOf('title')">
    <input :id="f.id" v-model="form.title" class="ad-i" type="text" autocomplete="off" maxlength="1000" :aria-describedby="f.describedby" :aria-invalid="f.invalid">
  </AdminField>
</template>
