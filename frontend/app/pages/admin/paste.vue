<script setup lang="ts">
import type { PasteResult } from '#core/paste-listings.ts'
import type { FieldError, ImportRecord, PastePreviewItem } from '~/types/api'
import type { PastePart } from '~/components/admin/AdminPasteRow.vue'

definePageMeta({ layout: 'admin', i18n: false })
useHead({ title: '貼上成交' })

const site = useSiteState()
const session = useAdminSession()
const { call, countPending } = useAdminApi()
const draft = usePasteDraft()
const rows = computed(() => draft.value.rows)
const today = computed(() => site.value.today)

const pageEl = useTemplateRef<HTMLElement>('pageEl')
const zoneEl = useTemplateRef<{ focus: () => void }>('zoneEl')
const dropEl = useTemplateRef<{ ask: () => Promise<boolean> }>('dropEl')
/** `quiet`: the list of pages already shows it, so it is only read out. */
const notice = ref<{ kind: 'ok' | 'bad', text: string, quiet?: boolean } | null>(null)
const done = shallowRef<ImportRecord | null>(null)
/** Something was pasted since: the result is of the send before, not of what is on screen now. */
const earlier = ref(false)

// ---------- taking in a paste ----------
function add(result: PasteResult) {
  const page = addPaste(draft.value, result)
  if (!page) {
    notice.value = { kind: 'bad', text: `一次最多處理 ${MAX_PASTE_ROWS} 筆，加上這頁就超過了，所以沒有加進來。先送出現有的，再貼這頁。` }
    return
  }
  strict.value = false
  problem.value = null
  const what = page.platforms.map((p) => `${PASTE_PLATFORM_TEXT[p.id]} ${p.count} 筆`).join('、')
  const clashed = rows.value.filter((r) => isOpen(r) && isClashed(r)).length
  const extra = [
    page.repeated && `其中 ${page.repeated} 筆剛才貼過，已經合併`,
    clashed && `有 ${clashed} 筆兩次貼的價格或日期不同，要填正確的`,
    page.unreadable && `另有 ${page.unreadable} 筆讀不出標題，沒有列出`,
    page.onSale && `另有 ${page.onSale} 筆還在賣，沒有列入`,
  ].filter(Boolean).join('；')
  earlier.value = true
  notice.value = { kind: page.unreadable || clashed ? 'bad' : 'ok', text: `讀到 ${what}${extra ? `，${extra}` : ''}。`, quiet: !extra }
  check()
}
function refuse(text: string) {
  notice.value = { kind: 'bad', text }
  earlier.value = true
}

const labels = computed(() => draft.value.pages.map((page, i) => ({
  page,
  name: `第 ${i + 1} 頁`,
  what: page.platforms.map((p) => `${PASTE_PLATFORM_TEXT[p.id]} ${p.count} 筆`).join('、'),
  // Asked of each paste that has something in it which the marketplace does not call sold.
  unsaid: unsaidOf(rows.value, page.id),
})))
const given = (list: readonly PasteRow[]) => list.every((r) => !needsSoldWord(r, draft.value.pages))
const shown = ref<number[]>([])
const showUnsaid = (id: number, event: Event) => {
  const others = shown.value.filter((x) => x !== id)
  shown.value = (event.target as HTMLDetailsElement).open ? [...others, id] : others
}
const dropping = ref('')
async function drop(id: number, name: string) {
  const mine = rows.value.filter((r) => r.pages.length === 1 && r.pages[0] === id)
  dropping.value = name
  if (mine.some((r) => r.touched) && !(await dropEl.value!.ask())) return
  dropPage(draft.value, id)
  await nextTick()
  zoneEl.value?.focus()
}

// ---------- asking the server ----------
const checking = ref(false)
const checkFailed = ref<string | null>(null)
/** Asks about the rows that have no answer yet, or about all of them. Writes nothing. */
async function check(all = false) {
  if (checking.value) return
  checking.value = true
  checkFailed.value = null
  let asked = rows.value.filter((r) => all || !r.check)
  while (asked.length > 0) {
    const answer = await call<{ items: PastePreviewItem[] }>('/admin/pastes/preview', { method: 'POST', body: previewBody(asked, today.value) })
    if (answer.ok) asked.forEach((row, i) => applyCheck(row, answer.data.items[i]!))
    else {
      const bad = answer.error.code === 'VALIDATION_FAILED' ? answer.error.details as (FieldError & { row: number | null })[] : []
      const refused = asked.filter((_, i) => bad.some((d) => d.row === i))
      if (!refused.length) {
        checkFailed.value = failureText(answer.error)
        break
      }
      // One bad row refuses the whole request. Say which, and go on with the others.
      const why = refused.slice(0, 3).map((row) => {
        const detail = bad.find((d) => d.row === asked.indexOf(row))!
        return `「${row.listing.title.slice(0, 40)}」${fieldErrorText(detail)}`
      }).join('；')
      notice.value = { kind: 'bad', text: `有 ${refused.length} 筆不能收，已經拿掉：${why}${refused.length > 3 ? '…' : ''}` }
      dropRows(draft.value, new Set(refused.map((r) => r.id)))
    }
    // More may have been pasted meanwhile.
    asked = rows.value.filter((r) => !r.check)
  }
  checking.value = false
}
onRelogin(() => {
  if (checkFailed.value) check()
  if (problem.value === EXPIRED_TEXT) problem.value = RELOGGED_TEXT
})
// A card added in another tab may fit more rows than the one it was added from.
let adding = false
const onLink = (event: MouseEvent) => {
  if ((event.target as Element).closest('a[href^="/admin/cards/new"]')) adding = true
}
function comeBack() {
  if (!adding || document.visibilityState !== 'visible' || busy.value) return
  adding = false
  check(true)
}
onMounted(() => {
  document.addEventListener('visibilitychange', comeBack)
  if (rows.value.some((r) => !r.check)) check()
})
onBeforeUnmount(() => document.removeEventListener('visibilitychange', comeBack))

// ---------- groups ----------
const GROUPS = [
  { kind: 'ready', title: '可以收錄', note: '卡號、稀有度、分數都對得上，已經勾好。' },
  { kind: 'confirm', title: '請確認', note: '卡片是系統猜的。比對標題和卡片，對的才勾。' },
  { kind: 'choose', title: '要自己選卡', note: '找不到卡片，或標題沒有分數。不選就放進待審。' },
  { kind: 'skip', title: '建議略過', note: '不會收錄。要留的按「救回」。' },
] as const
const groups = computed(() => GROUPS.map((g) => ({ ...g, rows: rows.value.filter((r) => groupOf(r) === g.kind) })).filter((g) => g.rows.length))
const known = computed(() => rows.value.filter((r) => groupOf(r) === 'known'))
const knownCounts = computed(() => ([['recorded', '已收錄'], ['pending', '在待審'], ['dismissed', '略過過']] as const)
  .map(([state, label]) => ({ label, n: known.value.filter((r) => r.check?.state === state).length })).filter((k) => k.n).map((k) => `${k.label} ${k.n} 筆`).join('、'))
const knownOpen = ref(false)
const waiting = computed(() => rows.value.filter((r) => !r.check).length)
const totals = computed(() => pasteTotals(rows.value))
const unsent = useUnsentPaste()

const open = ref<{ id: number, part: PastePart } | null>(null)
const ticks = () => [...pageEl.value?.querySelectorAll<HTMLInputElement>('[data-tick]') ?? []]
/** The rows' own boxes, without those of the groups. */
const rowTicks = () => ticks().filter((t) => t.dataset.row)
async function next(row: PasteRow) {
  await nextTick()
  const boxes = rowTicks()
  const at = boxes.findIndex((t) => Number(t.dataset.row) === row.id)
  // Onwards first, then whatever was passed over. With nothing left the focus stays: the send button
  // would be a space bar away.
  const work = new Set(rows.value.filter(needsWork).map((r) => r.id))
  ;[...boxes.slice(at + 1), ...boxes.slice(0, at)].find((t) => work.has(Number(t.dataset.row)))?.focus()
}
async function finish(row: PasteRow) {
  open.value = null
  await nextTick()
  const boxes = rowTicks()
  const at = boxes.findIndex((t) => Number(t.dataset.row) === row.id)
  ;(boxes[at + 1] ?? boxes[at])?.focus()
}
function jump(kind: string) {
  const heading = pageEl.value?.querySelector<HTMLElement>(`#pg-${kind} h2`)
  heading?.scrollIntoView({ block: 'start' })
  ;(pageEl.value?.querySelector<HTMLElement>(`#pg-${kind} [data-tick]`) ?? heading)?.focus({ preventScroll: true })
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) {
    event.preventDefault()
    send()
    return
  }
  if (event.metaKey || event.ctrlKey || event.altKey || !(event.target as HTMLElement).matches('[data-tick]')) return
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
  if (!step) return
  event.preventDefault()
  const all = ticks()
  all[all.indexOf(event.target as HTMLInputElement) + step]?.focus()
}
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))

// ---------- one day for all ----------
const dateless = computed(() => undated(rows.value))
const noDate = computed(() => dateless.value.filter((r) => !r.soldOn).length)
const old = computed(() => newGround(dateless.value.length ? rows.value : []).filter((id) => dateless.value.some((r) => r.listing.platformId === id)))
const sharedError = ref<string | null>(null)
function share() {
  const error = dateError(draft.value.sharedDate, today.value)
  sharedError.value = error && fieldErrorText(error)
  if (!error) shareDate(rows.value, draft.value.sharedDate)
}
watch(() => draft.value.sharedDate, () => (sharedError.value = null))

// ---------- sending ----------
const busy = ref(false)
const problem = ref<string | null>(null)
/** Set once sending was tried: from then on what is missing is an error. */
const strict = ref(false)
const problemEl = useTemplateRef<HTMLElement>('problemEl')
const doneEl = useTemplateRef<HTMLElement>('doneEl')

const unsold = computed(() => labels.value.filter((l) => !given(l.unsaid)))
const faulty = computed(() => rows.value.filter((r) => rowErrors(r, today.value).length))
const blocks = computed(() => {
  const priceless = faulty.value.filter((r) => priceOf(r) === null).length
  const others = faulty.value.filter((r) => rowErrors(r, today.value).some((e) => e.code !== 'MISSING_VALUE')).length
  const clashed = faulty.value.filter((r) => r.clash.date && !r.soldOn).length
  return [
    waiting.value && `${waiting.value} 筆還沒檢查`,
    unsold.value.length && `${unsold.value.map((l) => l.name).join('、')}要確認沒寫已售出的那幾筆`,
    noDate.value && `${noDate.value} 筆沒有成交日`,
    clashed && `${clashed} 筆兩次貼的日期不同`,
    priceless && `${priceless} 筆沒有價格`,
    others && `${others} 筆有欄位要改`,
  ].filter(Boolean) as string[]
})
const sendable = computed(() => totals.value.sale + totals.value.review + totals.value.dismiss)

/** To the first thing that keeps the rows from being sent. */
function goToBlock() {
  strict.value = true
  nextTick(() => {
    const find = (selector: string) => pageEl.value?.querySelector<HTMLElement>(selector)
    const target = unsold.value.length
      ? find(`#sold-${unsold.value[0]!.page.id}`)
      : noDate.value ? find('#paste-day') : find('.ad-pr.bad [data-price]') ?? find('.ad-pr.bad [data-tick]')
    target?.scrollIntoView({ block: 'center' })
    target?.focus({ preventScroll: true })
  })
}

async function send() {
  if (busy.value || checking.value || !unsent.value) return
  problem.value = null
  if (waiting.value) return check()
  if (blocks.value.length) return goToBlock()
  if (!sendable.value) return
  busy.value = true
  open.value = null
  const { body, sent } = recordBody(rows.value, today.value)
  // Everything that was on the page now leaves it. What is pasted while this is under way stays.
  const all = new Set(rows.value.map((r) => r.id))
  const answer = await call<ImportRecord>('/admin/pastes', { method: 'POST', body: { ...body } })
  busy.value = false
  if (answer.ok) {
    done.value = answer.data
    notice.value = null
    strict.value = false
    dropRows(draft.value, all)
    earlier.value = rows.value.length > 0
    countPending()
    await nextTick()
    window.scrollTo({ top: 0 })
    doneEl.value?.focus({ preventScroll: true })
    return
  }
  const { code, details } = answer.error
  if (code === 'DUPLICATE_LISTING') {
    const list = [...sent.sales, ...sent.reviews, ...sent.dismissed]
    await check(true)
    const taken = list.filter((r) => !isOpen(r)).length
    problem.value = checkFailed.value
      ? '有些成交剛剛已經在別處處理過，這次什麼都沒有寫入。重新檢查也失敗了，你的選擇都還在。'
      : taken === list.length
        ? `這 ${taken} 筆都已經在站上了，可能是上一次送出其實有成功。沒有重複計入。`
        : `有 ${taken} 筆剛剛已經在別處處理過，移到「已經處理過」了。這次什麼都沒有寫入，其他選擇都還在，再送出一次就好。`
  }
  else if (code === 'VALIDATION_FAILED') {
    let placed = 0
    for (const { list, row, ...error } of details as (FieldError & { list?: PasteList, row: number | null })[]) {
      const target = list && row !== null ? sent[list][row] : undefined
      if (!target) continue
      target.errors.push(error)
      placed++
    }
    problem.value = placed ? `沒有寫入：有 ${faulty.value.length} 筆要改。` : failureText(answer.error)
    if (placed) return goToBlock()
  }
  else problem.value = failureText(answer.error)
  await nextTick()
  problemEl.value?.focus()
}
</script>

<template>
  <div ref="pageEl" class="ad-paste" @click="onLink">
    <h1>貼上成交</h1>
    <p class="ad-by"><AdminDatasetTag :is-demo="false" /><span class="sub">這裡貼的一律算真實成交。<b v-if="site.isDemo">現在是示範站台，示範站不會顯示這些真實成交。</b></span></p>

    <section v-if="done" ref="doneEl" :class="earlier ? 'ad-prev' : 'ad-box ok'" tabindex="-1" :aria-label="earlier ? '上一次的送出結果' : '送出結果'">
      <AppIcon v-if="!earlier" name="check" />
      <p v-if="earlier" class="sub">上一次送出的：收錄 {{ done.acceptedRows }}、待審 {{ done.reviewRows }}、略過 {{ done.rejectedRows }}。之後貼的還沒送出。</p>
      <p v-else><b>已送出：收錄 {{ done.acceptedRows }}、待審 {{ done.reviewRows }}、略過 {{ done.rejectedRows }}。</b>按 ⌘V 可以接著貼下一頁。</p>
      <NuxtLink class="btn" :to="`/admin/imports/${done.id}`">看匯入紀錄</NuxtLink>
      <NuxtLink v-if="done.reviewRows" class="btn" :to="`/admin/reviews?importId=${done.id}`">審核這 {{ done.reviewRows }} 筆</NuxtLink>
    </section>

    <AdminPasteZone ref="zoneEl" :compact="rows.length > 0" @read="add" @refuse="refuse" />

    <div class="ad-live" role="status">
      <p v-if="notice?.quiet" class="vh">{{ notice.text }}</p>
      <p v-else-if="notice" class="ad-box" :class="notice.kind"><AppIcon :name="notice.kind === 'ok' ? 'check' : 'warn'" /><span>{{ notice.text }}</span></p>
      <p v-if="checking" class="sub ad-none">正在對照卡片目錄…</p>
    </div>
    <div v-if="checkFailed" class="ad-box" role="alert">
      <AppIcon name="warn" />
      <p><b>還沒檢查完。</b>{{ session.expired ? '登入已過期，登入後會自動再檢查。貼上的內容都還在。' : '貼上的內容都還在，再檢查一次就好。' }}</p>
      <button type="button" class="btn" :disabled="checking" @click="check()">再檢查一次</button>
    </div>

    <div v-if="rows.length" class="ad-stage" :class="{ dim: busy }" :inert="busy">
      <ul class="ad-pages" aria-label="已經貼上的頁">
        <li v-for="{ page, name, what, unsaid } in labels" :key="page.id" :class="{ ask: !given(unsaid) }">
          <p><b>{{ name }}</b>　{{ what }}<span v-if="page.repeated" class="sub">　{{ page.repeated }} 筆和前面重複</span><span v-if="page.onSale" class="sub">　另有 {{ page.onSale }} 筆還在賣，沒有列入</span></p>
          <button type="button" class="btn" @click="drop(page.id, name)">拿掉<span class="vh">{{ name }}</span></button>
          <div v-if="unsaid.length" class="ad-sold">
            <label class="ad-check"><input :id="`sold-${page.id}`" type="checkbox" :checked="given(unsaid)" @change="giveSoldWord(draft, page.id, ($event.target as HTMLInputElement).checked)"><b>沒寫已售出的 {{ unsaid.length }} 筆，都是已經賣掉的</b></label>
            <span class="sub">還在賣的，開價會被當成成交價。</span>
            <details class="ad-det" @toggle="showUnsaid(page.id, $event)">
              <summary>{{ shown.includes(page.id) ? '收起' : `看是哪 ${unsaid.length} 筆` }}<AppIcon name="down" small /></summary>
              <ul v-if="shown.includes(page.id)" class="ad-known">
                <li v-for="r in unsaid" :key="r.id">
                  <span class="ti" lang="ja">{{ r.listing.title }}</span>
                  <span class="sub">{{ r.listing.priceJpy === null ? '沒有價格' : formatYen(r.listing.priceJpy) }}　<a v-if="safeUrl(r.listing.url)" class="lnk ad-tap" :href="safeUrl(r.listing.url)!" target="_blank" rel="noopener noreferrer">{{ PASTE_PLATFORM_TEXT[r.listing.platformId] }}<AppIcon name="external" small /><span class="vh">（新分頁）</span></a></span>
                </li>
              </ul>
            </details>
          </div>
        </li>
      </ul>

      <section v-if="dateless.length" class="ad-day" :class="{ ask: noDate }" aria-label="成交日">
        <p v-if="noDate"><b>{{ noDate }} 筆沒有成交日。</b>平台的清單沒有寫，補上才能送出。</p>
        <p v-else><b>{{ dateless.length }} 筆用同一天</b>，都標「約」。要改就重選一天，或在該筆改。</p>
        <form novalidate @submit.prevent="share">
          <input id="paste-day" v-model="draft.sharedDate" class="ad-i date" type="date" aria-label="這些都用同一天" :min="EARLIEST_SALE" :max="today ?? undefined" :aria-invalid="sharedError ? true : undefined">
          <button type="submit" class="btn">這些都用同一天</button>
          <span class="sub">會標成「約」</span>
        </form>
        <p v-if="sharedError" class="ad-err"><AppIcon name="warn" small />{{ sharedError }}</p>
        <p v-if="old.length" class="ad-old"><AppIcon name="warn" small /><span>這次貼的 {{ old.map((id) => PASTE_PLATFORM_TEXT[id]).join('、') }} 沒有一筆是以前處理過的，清單裡可能有很久以前賣掉的，不要全部當成今天。點平台名稱開原頁核對，日期不同的在該筆改。</span></p>
      </section>

      <nav v-if="groups.length" class="ad-jump" aria-label="分組">
        <button v-for="g in groups" :key="g.kind" type="button" @click="jump(g.kind)">{{ g.title }} <b>{{ g.rows.length }}</b></button>
        <span v-if="known.length" class="sub">已經處理過 {{ known.length }}</span>
      </nav>
      <p v-if="groups.length" class="sub ad-keys"><kbd>↑</kbd><kbd>↓</kbd> 換筆　<kbd>空白鍵</kbd> 勾選　<kbd>1</kbd>–<kbd>6</kbd> 選候選　<kbd>Enter</kbd> 改卡片或分數　<kbd>D</kbd> 改日期　<kbd>X</kbd> 略過　<kbd>⌘Enter</kbd> 送出</p>

      <AdminPasteGroup v-for="g in groups" :key="g.kind" :kind="g.kind" :title="g.title" :note="g.note" :rows="g.rows" :today="today" :open="open" :strict="strict" @open="open = $event" @done="finish" @next="next" />

      <section v-if="known.length">
        <h2 class="ad-h2">已經處理過 {{ known.length }} 筆 <span class="sub">{{ knownCounts }}，不會再送出。</span></h2>
        <details class="ad-det" @toggle="knownOpen = ($event.target as HTMLDetailsElement).open">
          <summary>{{ knownOpen ? '收起' : '看是哪些' }}<AppIcon name="down" small /></summary>
          <ul v-if="knownOpen" class="ad-known">
            <li v-for="r in known" :key="r.id">
              <span class="ti" lang="ja">{{ r.listing.title }}</span>
              <span class="sub">{{ PASTE_PLATFORM_TEXT[r.listing.platformId] }}　<NuxtLink v-if="r.check!.state === 'recorded'" class="lnk ad-tap" :to="`/admin/sales/${r.check!.existingId}`">成交 #{{ r.check!.existingId }}</NuxtLink><NuxtLink v-else-if="r.check!.state === 'pending'" class="lnk ad-tap" :to="`/admin/reviews?id=${r.check!.existingId}`">待審 #{{ r.check!.existingId }}</NuxtLink><template v-else>已略過</template></span>
            </li>
          </ul>
        </details>
      </section>
      <p v-if="!unsent" class="ad-none"><b>這些都處理過了，沒有要送出的。</b>直接貼下一頁就好。</p>
    </div>

    <div v-if="unsent || problem" class="ad-decide">
      <p v-if="problem" ref="problemEl" class="ad-box bad" role="alert" tabindex="-1"><AppIcon name="warn" /><span>{{ problem }}</span></p>
      <div v-if="unsent" class="ad-will">
        <p class="ad-tot">收錄 <b>{{ totals.sale }}</b>　待審 <b>{{ totals.review }}</b>　略過 <b>{{ totals.dismiss }}</b><template v-if="totals.leave">　不送出 <b>{{ totals.leave }}</b></template></p>
        <p v-if="blocks.length" class="ad-stop"><AppIcon name="warn" small />還不能送出：{{ blocks.join('、') }}</p>
        <p v-else>{{ totals.review ? `沒勾也沒略過的 ${totals.review} 筆會放進待審。` : '每一筆都決定好了。' }}</p>
      </div>
      <div v-if="unsent" class="ad-btns">
        <button type="button" class="btn pri" :disabled="busy || checking || (!sendable && !blocks.length)" @click="send">{{ busy ? '送出中…' : blocks.length ? '看還缺什麼' : `送出 ${sendable} 筆` }}</button>
      </div>
    </div>

    <AdminConfirm ref="dropEl" :title="`拿掉${dropping}`" yes="拿掉">
      <p>你在這頁改過的選擇也會一起拿掉。要找回來得重新貼一次。</p>
    </AdminConfirm>
  </div>
</template>
