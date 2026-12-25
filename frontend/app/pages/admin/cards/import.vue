<script setup lang="ts">
import type { CardImportRecord } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: '匯入卡片 CSV' })

const back = useCardListAddress()
const { busy, checked, done, fileProblems, failure, choose, send, errorOf } = useAdminImport<CardImportRecord>({
  path: '/admin/cards/imports',
  proof: (check) => ({ planHash: check.planHash }),
  explain: (error) => {
    if (error.code === 'PLAN_CHANGED') return { text: '檢查之後目錄變了，還沒寫入。下面是剛才重新檢查的結果，看過再按匯入。', redo: true }
    if (error.code === 'DUPLICATE_CARD') return { text: '匯入途中目錄被改過，這次整個檔案都沒有寫入。請重新檢查一次。', recheck: true }
    if (error.status === 0) return { text: '連不上伺服器，或選好的檔案在檢查後被改過。重新選一次檔案再試；同一張卡不會出現兩次。' }
    return { text: failureText(error) }
  },
})
const writes = computed(() => (checked.value ? checked.value.createdRows + checked.value.updatedRows : 0))
const parts = (r: CardImportRecord) => [
  { op: '', label: '總列數', n: r.totalRows, note: '不含表頭與空白列' },
  { op: '=', label: '新增', n: r.createdRows, note: '目錄裡還沒有的卡' },
  { op: '+', label: '更新', n: r.updatedRows, note: r.updatedRows ? '改了哪裡見下方' : '目錄裡已有的卡' },
  { op: '+', label: '沒有變動', n: r.unchangedRows, note: '和目錄一樣' },
  { op: '+', label: '錯誤', n: r.errorRows, note: r.errorRows ? '不寫入，見下方' : '不寫入', bad: r.errorRows > 0 },
]
// Cards that no row names, changed because their other rarity is added. `changes` is cut at 1,000, and
// then they cannot be counted.
function linked(r: CardImportRecord): string | null {
  const will = r.dryRun ? '會' : ''
  if (r.changes.length >= 1000) return r.createdRows ? `改動超過 1,000 處，清單只列出一部分。可能另有卡${will}連帶改成「還有別種」，張數算不出來。` : null
  const n = new Set(r.changes.map((c) => c.cardId)).size - r.updatedRows
  return n > 0 ? `另有 ${formatNumber(n)} 張卡${will}連帶改成「還有別種」（新增了同卡號的另一種稀有度），不算在上面的更新數裡。` : null
}
// Allowed, because a few sets were really used again in a later series, but usually a typing error.
const mixed = (r: CardImportRecord): string | null => (r.mixedSets.length
  ? `同一個系列代號有不同期別：${r.mixedSets.map((s) => `${s.setCode}（第 ${s.series.join('、')} 期）`).join('、')}。BPT、SDX 本來就是這樣，其他的多半是填錯，請確認。`
  : null)
const again = '改好後可以整個檔案重新上傳，已經匯入的列會算成「沒有變動」。'

const NEED = { always: '必填', newSet: '新系列必填', newCard: '新卡至少填一個', never: '可不填' }
const download = () => downloadCsv('tcg-radar-cards-template.csv', cardCsvTemplate())
</script>

<template>
  <div>
    <p><NuxtLink class="crumb" :to="back"><AppIcon name="left" small />卡片目錄</NuxtLink></p>
    <h1>匯入卡片 CSV</h1>
    <form class="ad-narrow" novalidate @submit.prevent="send(true)">
      <AdminField v-slot="f" label="檔案" name="file" :error="errorOf('file')" hint="UTF-8 的 CSV，5 MB 以內。卡號與稀有度已在目錄就更新，沒有就新增">
        <input :id="f.id" ref="input" class="ad-file" type="file" accept=".csv,text/csv" :aria-describedby="f.describedby" :aria-invalid="f.invalid" @change="choose">
      </AdminField>
      <div class="ad-acts">
        <button type="submit" class="btn" :class="{ pri: !checked }" :disabled="busy !== null">{{ busy === 'check' ? '檢查中…' : checked ? '重新檢查' : '檢查檔案' }}</button>
        <span class="sub">只檢查，不會寫入任何資料</span>
      </div>
    </form>

    <div aria-live="polite">
      <div v-if="failure && !checked" ref="failureEl" class="ad-box bad" tabindex="-1"><AppIcon name="warn" /><p>{{ failure }}</p></div>
      <section v-else-if="fileProblems.length" class="ad-res">
        <h2 ref="resultHeading" class="ad-h2" tabindex="-1">這個檔案讀不了，什麼都沒有寫入</h2>
        <AdminFileProblems :problems="fileProblems" />
      </section>
      <section v-else-if="checked" class="ad-res">
        <h2 ref="resultHeading" class="ad-h2" tabindex="-1">檢查結果 <span class="sub">還沒有寫入</span></h2>
        <AdminSum :parts="parts(checked)" />
        <p v-if="linked(checked)" class="ad-linked">{{ linked(checked) }}</p>
        <div v-if="mixed(checked)" class="ad-box"><AppIcon name="warn" /><p>{{ mixed(checked) }}</p></div>
        <div v-if="failure" ref="failureEl" class="ad-box bad" tabindex="-1"><AppIcon name="warn" /><p>{{ failure }}</p></div>
        <div class="ad-acts">
          <button v-if="writes" type="button" class="btn pri" :disabled="busy !== null" @click="send(false)">{{ busy === 'import' ? '匯入中…' : `匯入 ${formatNumber(writes)} 張卡` }}</button>
          <b v-else>{{ checked.errorRows || !checked.totalRows ? '沒有可以匯入的列。' : '目錄已經和檔案一樣，不用匯入。' }}</b>
          <span v-if="writes && checked.errorRows" class="sub">有錯誤的 {{ checked.errorRows }} 列不會寫入</span>
        </div>
        <AdminImportIssues :record="checked" :columns="CARD_CSV_COLUMNS" :again="again" />
        <AdminCardChanges :record="checked" />
      </section>
      <section v-else-if="done" class="ad-res">
        <h2 ref="resultHeading" class="ad-h2" tabindex="-1">已匯入 <span class="sub">{{ done.fileName }}</span></h2>
        <AdminSum :parts="parts(done)" />
        <p v-if="linked(done)" class="ad-linked">{{ linked(done) }}</p>
        <div class="ad-acts"><NuxtLink class="btn pri" to="/admin/cards">看卡片目錄</NuxtLink></div>
        <AdminImportIssues :record="done" :columns="CARD_CSV_COLUMNS" :again="again" />
        <AdminCardChanges :record="done" />
      </section>
    </div>

    <section>
      <h2 class="ad-h2">欄位說明</h2>
      <div class="ad-guide">
        <p>一列是一張卡，欄位順序不限。必填的只有卡號和稀有度；新卡還要有期別（同系列的卡都同期時可以省略）和至少一個卡名。</p>
        <p><b>空白欄位表示不改。</b>匯入不會清掉目錄裡的資料，要清空請到單張編輯。</p>
        <button type="button" class="btn" @click="download">下載範本 CSV</button>
        <p class="sub">範本有表頭和一列虛構的示範，匯入前請刪掉那一列。</p>
      </div>
      <details class="ad-det">
        <summary>各欄的寫法<AppIcon name="down" small /></summary>
        <AdminCsvColumns :columns="CARD_CSV_COLUMNS" :need="NEED" />
      </details>
    </section>
  </div>
</template>
