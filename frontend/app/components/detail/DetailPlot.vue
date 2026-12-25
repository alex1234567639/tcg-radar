<script setup lang="ts">
const saleDate = useSaleDate()
// Draws one layout. All coordinates are computed in utils/chart.ts.
import type { ChartLayout, PlotPoint } from '../../utils/chart'

defineProps<{ layout: ChartLayout, label: string, active?: PlotPoint | null }>()
const { t, locale } = useI18n()
const clip = useId()

const company = (grade: string) => splitGrade(grade).company.toLowerCase()
const title = (p: PlotPoint) =>
  `${formatGradeLabel(p.grade)} ${saleDate(p)} ${formatYen(p.priceJpy)}`
</script>

<template>
  <svg :viewBox="`0 0 ${layout.width} ${layout.height}`" role="img" :aria-label="label">
    <clipPath :id="clip"><rect :x="layout.left" :y="layout.top - 6" :width="layout.right - layout.left" :height="layout.bottom - layout.top + 12" /></clipPath>
    <template v-for="(tick, i) in layout.yTicks" :key="tick.value">
      <line :class="i ? 'grid' : 'axis'" :x1="layout.left" :x2="layout.right" :y1="tick.y" :y2="tick.y" />
      <text :x="layout.left - 8" :y="tick.y + 4" text-anchor="end">{{ tickLabel(tick.value, locale) }}</text>
    </template>
    <template v-for="tick in layout.xTicks" :key="tick.label">
      <line class="axis" :x1="tick.x" :x2="tick.x" :y1="layout.bottom" :y2="layout.bottom + 5" />
      <text :x="tick.x" :y="layout.height - 5" text-anchor="middle">{{ tick.label }}</text>
    </template>
    <polyline
      v-for="s in layout.series"
      :key="`l${s.grade}`"
      class="ln-m"
      :class="company(s.grade)"
      :points="s.line"
      :clip-path="`url(#${clip})`"
    />
    <line v-if="active" class="cross" :x1="active.x" :x2="active.x" :y1="layout.top - 6" :y2="layout.bottom" />
    <template v-for="s in layout.series" :key="`p${s.grade}`">
      <template v-for="p in s.points" :key="p.saleId">
        <path v-if="p.off" class="off-mk" :class="company(p.grade)" :d="p.off === 'top' ? `M${p.x} ${p.y - 5}l6.5 11h-13z` : `M${p.x} ${p.y + 6}l6.5 -11h-13z`">
          <title>{{ title(p) }}</title>
        </path>
        <circle v-else-if="company(p.grade) === 'psa'" class="pt psa" :cx="p.x" :cy="p.y" :r="active?.saleId === p.saleId ? 6.5 : 4.5" />
        <rect v-else class="pt ars" :x="p.x - (active?.saleId === p.saleId ? 6 : 4)" :y="p.y - (active?.saleId === p.saleId ? 6 : 4)" :width="active?.saleId === p.saleId ? 12 : 8" :height="active?.saleId === p.saleId ? 12 : 8" />
      </template>
    </template>
    <text v-for="(o, i) in layout.offLabels" :key="`o${i}`" :x="o.x" :y="o.y" :text-anchor="o.anchor">
      {{ o.outlierText ? t('detail.chartOutlier', { price: formatYen(o.priceJpy) }) : formatYen(o.priceJpy) }}
    </text>
    <template v-for="s in layout.series" :key="`e${s.grade}`">
      <text v-if="s.endY !== null" class="k" :x="layout.right + 6" :y="s.endY + 4">{{ formatGradeLabel(s.grade) }}</text>
    </template>
  </svg>
</template>
