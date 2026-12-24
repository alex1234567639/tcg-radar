<script setup lang="ts">
import type { FieldError, ImportRecord, Paged } from '~/types/api'

definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: 'CSV 匯入' })

interface FileProblem { line: number, code: string, column: string | null }

const { call, countPending } = useAdminApi()
const site = useSiteState()

const file = shallowRef<File | null>(null)
const isDemo = ref<boolean | null>(null)
const busy = ref<'check' | 'import' | null>(null)
const checked = shallowRef<ImportRecord | null>(null)
const done = shallowRef<ImportRecord | null>(null)
const errors = ref<FieldError[]>([])
const fileProblems = ref<FileProblem[]>([])
const failure = ref<string | null>(null)
const input = useTemplateRef<HTMLInputElement>('input')
const resultHeading = useTemplateRef<HTMLElement>('resultHeading')
const failureEl = useTemplateRef<HTMLElement>('failureEl')
onRelogin(() => {
  if (failure.value === EXPIRED_TEXT) failure.value = RELOGGED_TEXT
})

function reset() {
  latest++
  busy.value = null
  checked.value = null
  done.value = null
  errors.value = []
  fileProblems.value = []
  failure.value = null
}
let latest = 0
function choose(event: Event) {
  reset()
  file.value = (event.target as HTMLInputElement).files?.[0] ?? null
}
// The answer of a check holds for one file and one kind of data only.
watch(isDemo, (value) => {
  if (value !== null) reset()
})

async function send(dryRun: boolean) {
  if (busy.value) return
  const chosen = file.value
  const sending = isDemo.value
  if (dryRun) reset()
  if (!chosen) errors.value.push({ field: 'file', code: 'MISSING_VALUE', value: null })
  if (sending === null) errors.value.push({ field: 'isDemo', code: 'MISSING_VALUE', value: null })
  if (!chosen || sending === null) {
    document.getElementById(chosen ? 'f-isDemo' : 'f-file')?.focus()
    return
  }
  if (chosen.size > MAX_CSV_BYTES) {
    failure.value = failureText({ code: 'FILE_TOO_LARGE', status: 413, details: [] })
    await nextTick()
    failureEl.value?.focus()
    return
  }
  const mine = ++latest
  failure.value = null
  busy.value = dryRun ? 'check' : 'import'
  const body = new FormData()
  body.append('isDemo', String(sending))
  body.append('dryRun', String(dryRun))
  body.append('file', chosen)
  const answer = await call<ImportRecord>('/admin/imports', { method: 'POST', body })
  if (!dryRun) {
    history.refresh()
    countPending()
  }
  if (mine !== latest) return
  busy.value = null
  if (answer.ok) {
    checked.value = dryRun ? answer.data : null
    if (!dryRun) {
      done.value = answer.data
      file.value = null
      isDemo.value = null
      if (input.value) input.value.value = ''
    }
  }
  else if (answer.error.code === 'VALIDATION_FAILED') {
    checked.value = null
    const details = answer.error.details as (FieldError | FileProblem)[]
    fileProblems.value = details.filter((d): d is FileProblem => 'line' in d)
    errors.value = details.filter((d): d is FieldError => 'field' in d)
  }
  else if (answer.error.code === 'DUPLICATE_LISTING') {
    // The check no longer holds. After any other failure it does, and can be sent again as it is.
    checked.value = null
    failure.value = '匯入途中有相同的商品編號被寫入，這次整個檔案都沒有寫入。請重新檢查一次。'
  }
  else if (answer.error.status === 0) failure.value = '連不上伺服器，或選好的檔案在檢查後被改過。重新選一次檔案再試；重複的商品編號不會被寫入兩次。'
  else failure.value = failureText(answer.error)
  await nextTick()
  ;(failureEl.value ?? resultHeading.value)?.focus()
}
const errorOf = (field: string) => {
  const found = errors.value.find((e) => e.field === field)
  return found ? fieldErrorText(found) : null
}
const writes = computed(() => (checked.value ? checked.value.acceptedRows + checked.value.reviewRows + checked.value.rejectedRows : 0))

// ---------- history ----------
const kind = ref('')
const history = useAdminGet<Paged<ImportRecord>>(() => `/admin/imports?limit=20${kind.value ? `&isDemo=${kind.value}` : ''}`)
const older = ref<ImportRecord[]>([])
const cursor = ref<string | null>(null)
const moreFailed = ref(false)
const loadingMore = ref(false)
watch(history.data, (page) => {
  older.value = []
  cursor.value = page?.nextCursor ?? null
  moreFailed.value = false
})
const records = computed(() => [...(history.data.value?.items ?? []), ...older.value])
async function more() {
  const from = cursor.value
  const page = history.data.value
  loadingMore.value = true
  const answer = await call<Paged<ImportRecord>>(`/admin/imports?limit=20&cursor=${from}${kind.value ? `&isDemo=${kind.value}` : ''}`)
  loadingMore.value = false
  // The first page changed meanwhile: these rows belong to another list.
  if (page !== history.data.value) return
  moreFailed.value = !answer.ok
  if (!answer.ok) return
  older.value = [...older.value, ...answer.data.items]
  cursor.value = answer.data.nextCursor
}
</script>

<template>
  <div>
    <h1>CSV 匯入</h1>
    <form class="ad-narrow" novalidate @submit.prevent="send(true)">
      <AdminField v-slot="f" label="檔案" name="file" :error="errorOf('file')" hint="UTF-8 的 CSV，5 MB 以內">
        <input :id="f.id" ref="input" class="ad-file" type="file" accept=".csv,text/csv" :aria-describedby="f.describedby" :aria-invalid="f.invalid" @change="choose">
      </AdminField>
      <AdminField v-slot="f" label="資料種類" name="isDemo" group :error="errorOf('isDemo')" hint="整個檔案只能是同一種">
        <AdminDatasetPicker :id="f.id" v-model="isDemo" name="isDemo" />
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
        <ul class="ad-list">
          <li v-for="(p, i) in fileProblems" :key="i"><AppIcon name="warn" small />{{ (FILE_ERROR_TEXT as Record<string, string>)[p.code] ?? p.code }}<code v-if="p.column">{{ p.column }}</code></li>
        </ul>
      </section>
      <section v-else-if="checked" class="ad-res">
        <h2 ref="resultHeading" class="ad-h2" tabindex="-1">檢查結果 <AdminDatasetTag :is-demo="checked.isDemo" /> <span class="sub">還沒有寫入</span></h2>
        <AdminCounts :record="checked" />
        <div v-if="failure" ref="failureEl" class="ad-box bad" tabindex="-1"><AppIcon name="warn" /><p>{{ failure }}</p></div>
        <div class="ad-acts">
          <button v-if="writes" type="button" class="btn pri" :disabled="busy !== null" @click="send(false)">
            {{ busy === 'import' ? '匯入中…' : `匯入 ${writes} 列${checked.isDemo ? '示範資料' : '真實成交'}` }}
          </button>
          <b v-else>沒有可以匯入的列。</b>
          <span v-if="writes && checked.errorRows" class="sub">有錯誤的 {{ checked.errorRows }} 列不會寫入</span>
        </div>
        <AdminImportIssues :record="checked" />
      </section>
      <section v-else-if="done" class="ad-res">
        <h2 ref="resultHeading" class="ad-h2" tabindex="-1">已匯入 <AdminDatasetTag :is-demo="done.isDemo" /> <span class="sub">{{ done.fileName }}　匯入 #{{ done.id }}</span></h2>
        <AdminCounts :record="done" />
        <div class="ad-acts">
          <NuxtLink v-if="done.reviewRows + done.rejectedRows" class="btn pri" :to="`/admin/reviews?importId=${done.id}`">審核這次的 {{ done.reviewRows + done.rejectedRows }} 筆</NuxtLink>
          <NuxtLink class="btn" :to="`/admin/imports/${done.id}`">看這次匯入的紀錄</NuxtLink>
        </div>
        <AdminImportIssues :record="done" />
      </section>
    </div>

    <AdminCsvGuide />

    <section>
      <div class="ad-hd">
        <h2 class="ad-h2">匯入紀錄</h2>
        <span class="sel">
          <select v-model="kind" aria-label="資料種類"><option value="">示範與真實</option><option value="true">只看示範</option><option value="false">只看真實</option></select>
          <AppIcon name="down" />
        </span>
      </div>
      <AdminFailure v-if="history.error.value" what="匯入紀錄" :error="history.error.value" @retry="history.refresh()" />
      <LoadingRows v-if="history.pending.value && !history.data.value" />
      <template v-else-if="history.data.value">
        <AdminImportTable v-if="records.length" :items="records" :today="site.today" :class="{ dim: history.pending.value }" />
        <p v-else class="sub ad-none">{{ kind ? '沒有這種資料的匯入紀錄。' : '還沒有匯入過。' }}</p>
        <button v-if="cursor" type="button" class="btn ad-more" :disabled="loadingMore" @click="more">{{ moreFailed ? '讀取失敗，再試一次' : '看更早的' }}</button>
      </template>
    </section>
  </div>
</template>
