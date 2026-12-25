<script setup lang="ts">
import type { ChartData, GradeToken, StatsPeriod } from '~/types/api'
import type { PlotPoint } from '../../utils/chart'

const props = defineProps<{
  /** One prop, so that a change of several parameters is one request, never a mix of old and new. */
  path: string
  grade: GradeToken
  compare: GradeToken | null
  options: GradeToken[]
  period: StatsPeriod
  dim: boolean
}>()
const emit = defineEmits<{ compare: [grade: GradeToken | null] }>()
const { t, locale } = useI18n()

// Not awaited: useAsyncData still waits for it during server rendering.
const { data, error, pending, refresh } = useApi<ChartData>(() => props.path)

const open = ref(false)
watch(() => [props.grade, props.period], () => (open.value = false))

// Adding, removing or closing takes away the button that was pressed; its counterpart takes over.
const toggle = useTemplateRef<HTMLButtonElement>('toggle')
const remove = useTemplateRef<HTMLButtonElement>('remove')
let refocus = false
watch(() => props.compare, () => {
  if (!refocus) return
  refocus = false
  moveFocus(remove.value ?? toggle.value)
}, { flush: 'post' })
function setCompare(grade: GradeToken | null) {
  open.value = false
  refocus = true
  emit('compare', grade)
}
async function closeList() {
  open.value = false
  await nextTick()
  moveFocus(toggle.value)
}

// The server cannot know the width: it draws three, CSS shows the closest, and the browser then redraws.
const box = useTemplateRef<HTMLElement>('box')
const width = ref(0)
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => (width.value = Math.floor(entry!.contentRect.width)))
  watch(box, (el) => {
    observer!.disconnect()
    if (el) observer!.observe(el)
  }, { immediate: true })
})
onUnmounted(() => observer?.disconnect())

// The period of the chart on screen: it lags behind the props while loading and after a failure.
const shown = ref(props.period)
watch(data, () => (shown.value = props.period))
const stale = computed(() => !!error.value && !!data.value)
const loading = computed(() => props.dim || (pending.value && !!data.value))

const hasPoints = computed(() => !!data.value?.series.some((s) => s.points.length))
const range = computed(() => (shown.value === 'all' ? t('detail.periodAll') : t('detail.periodRecent', { days: shown.value })))
const label = computed(() => t('detail.chartLabel', {
  grades: (data.value?.series ?? []).map((s) => formatGradeLabel(s.grade)).join(locale.value === 'en' ? ', ' : '、'),
  range: range.value,
}))
const labelWidth = computed(() => (locale.value === 'en' ? 112 : 100))
const layouts = computed(() => {
  if (!data.value || !hasPoints.value) return []
  const widths = width.value > 0 ? [width.value] : [330, 540, 720]
  return widths.map((w) => chartLayout(data.value!, w, locale.value, labelWidth.value))
})

const active = ref<PlotPoint | null>(null)
watch([data, width], () => (active.value = null))

function point(event: PointerEvent) {
  const layout = width.value > 0 ? layouts.value[0] : undefined
  if (!layout || !box.value) return
  const rect = box.value.getBoundingClientRect()
  active.value = nearestPoint(layout.points, event.clientX - rect.left, event.clientY - rect.top)
}
function key(event: KeyboardEvent) {
  const points = layouts.value[0]?.points
  if (!points?.length) return
  if (event.key === 'Escape') {
    active.value = null
    return
  }
  const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
  if (!step) return
  event.preventDefault()
  const at = points.findIndex((p) => p.saleId === active.value?.saleId)
  // The first press starts from the newest sale.
  active.value = points[at < 0 ? points.length - 1 : Math.min(points.length - 1, Math.max(0, at + step))]!
}
const leave = (event: PointerEvent) => {
  // A touch keeps its answer on screen after the finger lifts.
  if (event.pointerType === 'mouse') active.value = null
}
const tip = computed(() => {
  const p = active.value
  if (!p) return null
  const right = p.x > width.value / 2
  const approx = data.value?.series.some((s) => s.points.some((q) => q.saleId === p.saleId && q.soldOnApprox))
  const date = approx ? t('common.approxDate', { date: fullDate(p.soldOn) }) : fullDate(p.soldOn)
  return {
    head: `${formatGradeLabel(p.grade)} ${date}`,
    price: formatYen(p.priceJpy),
    platform: p.platform.name,
    outlier: p.outlier,
    style: right ? { right: `${width.value - p.x + 10}px` } : { left: `${p.x + 10}px` },
  }
})
const note = computed(() => {
  const unit = data.value?.lineUnit
  const first = unit === 'month' ? 'detail.chartNote' : unit === 'quarter' ? 'detail.chartNoteQuarter' : 'detail.chartNotePoints'
  return [t(first), t('detail.chartAxisNote')].join(locale.value === 'en' ? ' ' : '')
})
const companyOf = (grade: GradeToken) => splitGrade(grade).company
</script>

<template>
  <figure class="chart" :class="{ dim: loading }">
    <ErrorState v-if="error" :title="$t('states.errorTitle')" @retry="refresh" />
    <LoadingRows v-if="!data && !error" />
    <div v-if="data" :class="{ dim: stale && !loading }">
      <p v-if="stale && shown !== period" class="sub">{{ range }}</p>
      <div class="lg">
        <span v-for="s in data.series" :key="s.grade">
          <svg viewBox="0 0 22 12" aria-hidden="true" :class="companyOf(s.grade).toLowerCase()">
            <path d="M0 6h22" />
            <circle v-if="companyOf(s.grade) === 'PSA'" cx="11" cy="6" r="4.5" />
            <rect v-else x="7" y="2" width="8" height="8" />
          </svg>{{ formatGradeLabel(s.grade) }}
        </span>
        <button v-if="compare" ref="remove" type="button" class="tb cmp" @click="setCompare(null)">
          <AppIcon name="close" small />{{ $t('detail.compareRemove', { grade: formatGradeLabel(compare) }) }}
        </button>
        <button v-else-if="options.length" ref="toggle" type="button" class="tb cmp" :aria-expanded="open" @click="open = !open">
          {{ $t('detail.compareAdd') }}<AppIcon name="down" small />
        </button>
      </div>
      <div v-if="open && !compare" class="cmp-list" @keydown.esc="closeList">
        <div class="opt">
          <button v-for="o in options" :key="o" type="button" @click="setCompare(o)">{{ formatGradeLabel(o) }}</button>
        </div>
        <p class="note">{{ $t('detail.compareNote') }}</p>
      </div>
      <div class="cw-c">
        <div
          v-if="hasPoints"
          ref="box"
          class="cw"
          tabindex="0"
          role="group"
          :aria-label="$t('detail.chartKeys')"
          @keydown="key"
          @blur="active = null"
          @pointermove="point"
          @pointerdown="point"
          @pointerleave="leave"
        >
          <DetailPlot
            v-for="(layout, i) in layouts"
            :key="width > 0 ? 'live' : i"
            :class="width > 0 ? undefined : `pre v${i}`"
            :layout="layout"
            :label="label"
            :active="active"
          />
          <div v-if="tip" class="tip" :style="tip.style">
            <span>{{ tip.head }}</span>
            <b>{{ tip.price }}</b>
            <span :lang="kanaLang(tip.platform)">{{ tip.platform }}</span>
            <span v-if="tip.outlier">{{ $t(tip.outlier === 'high' ? 'states.outlierHigh' : 'states.outlierLow') }}</span>
          </div>
        </div>
        <p class="vh" aria-live="polite">{{ tip ? `${tip.head} ${tip.price} ${tip.platform}` : '' }}</p>
      </div>
      <p class="note"><Clauses :text="note" /></p>
    </div>
  </figure>
</template>
