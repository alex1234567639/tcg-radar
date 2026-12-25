// Geometry of the price chart, in real pixels so that text keeps its 12px size.
import type { ChartData, GradeToken } from '../types/api.ts'

export const chartHeight = (width: number): number => (width < 440 ? 250 : width < 660 ? 290 : 330)

const DAY = 86_400_000
const toDay = (date: string): number => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY)
const fromDay = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10)

/** Round steps (1, 2, 2.5, 3, 5 × 10ⁿ) giving about three intervals that cover the values. */
export function priceTicks(values: readonly number[]): number[] {
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (min === max) {
    min *= 0.9
    max *= 1.1
  }
  const rough = (max - min) / 3
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = Math.max(1, [1, 2, 2.5, 3, 5, 10].map((m) => m * power).find((s) => s >= rough)!)
  const ticks: number[] = []
  for (let v = Math.floor(min / step) * step; ; v += step) {
    ticks.push(Math.round(v))
    if (v >= max) return ticks
  }
}

/**
 * Hand written so that the server and the browser format identically. Ticks are whole yen, so four
 * decimals show them exactly: rounding any shorter would give neighbours with a small step one label.
 */
export function tickLabel(value: number, locale: string): string {
  const short = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 })
  if (locale === 'en') return value >= 1000 ? `${short(value / 1000)}k` : String(value)
  if (value < 10_000) return value.toLocaleString('en-US')
  return `${short(value / 10_000)}${locale === 'ja' ? '万' : ' 萬'}`
}

/** Day ticks for short periods, month starts otherwise, thinned so that labels never touch. */
export function dateTicks(from: string, to: string, width: number): { day: number, label: string }[] {
  const first = toDay(from)
  const last = toDay(to)
  const span = last - first
  const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`
  if (span <= 45) {
    const step = Math.max(1, Math.ceil((span + 1) / Math.max(2, Math.floor(width / 48))))
    const out: { day: number, label: string }[] = []
    // Counted back from today, so the newest day is always labelled.
    for (let day = last; day >= first; day -= step) out.unshift({ day, label: md(fromDay(day)) })
    return out
  }
  const starts: string[] = []
  let year = Number(from.slice(0, 4))
  let month = Number(from.slice(5, 7))
  for (;;) {
    const date = `${year}-${String(month).padStart(2, '0')}-01`
    if (date > to) break
    if (date >= from) starts.push(date)
    if (++month > 12) {
      month = 1
      year++
    }
  }
  const long = span > 366
  const fit = Math.max(2, Math.floor(width / (long ? 68 : 44)))
  const every = [1, 2, 3, 6, 12, 24, 60].find((n) => starts.length / n <= fit) ?? 120
  return starts
    // Aligned to the calendar (January first), not to wherever the data happens to begin.
    .filter((date) => (Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1) % every === 0)
    .map((date) => ({ day: toDay(date), label: long ? `${date.slice(0, 4)}/${Number(date.slice(5, 7))}` : md(date) }))
}

export interface PlotPoint {
  grade: GradeToken
  saleId: string
  soldOn: string
  soldOnApprox: boolean
  priceJpy: number
  platform: { id: string, name: string }
  outlier: 'high' | 'low' | null
  x: number
  y: number
  /** Set when the price is outside the axis: drawn as a triangle on that edge. */
  off: 'top' | 'bottom' | null
}

export interface OffLabel {
  x: number
  y: number
  anchor: 'start' | 'end'
  priceJpy: number
  outlierText: boolean
}

export interface ChartLayout {
  width: number
  height: number
  left: number
  right: number
  top: number
  bottom: number
  yTicks: { value: number, y: number }[]
  xTicks: { x: number, label: string }[]
  series: { grade: GradeToken, points: PlotPoint[], line: string, endY: number | null }[]
  /** Every point, oldest first: the order the arrow keys follow. */
  points: PlotPoint[]
  offLabels: OffLabel[]
}

const INSET = 8
const RIGHT = 56
const TOP = 34
const BOTTOM = 26
const LABEL_ROW = 14

export function chartLayout(data: ChartData, width: number, locale: string, labelWidth = 92): ChartLayout {
  const height = chartHeight(width)
  const all = data.series.flatMap((s) => s.points)
  const normal = all.filter((p) => p.outlier === null)
  const ticks = priceTicks((normal.length ? normal : all).map((p) => p.priceJpy))
  const min = ticks[0]!
  const max = ticks.at(-1)!
  const left = Math.max(40, Math.max(...ticks.map((v) => tickLabel(v, locale).length)) * 7 + 12)
  const right = width - RIGHT
  const from = data.from ?? data.to
  const first = toDay(from)
  const span = toDay(data.to) - first
  const xOfDay = (day: number) =>
    span === 0 ? (left + right) / 2 : left + INSET + ((day - first) / span) * (right - left - 2 * INSET)
  const x = (date: string) => xOfDay(toDay(date))

  // Off-axis sales above the plot may need several label rows, which push the plot down.
  const highs = all.filter((p) => p.priceJpy > max).sort((a, b) => a.soldOn.localeCompare(b.soldOn))
  const rowEnds: number[] = []
  const placed = highs.flatMap((p) => {
    const at = x(p.soldOn)
    const anchor = at > (left + right) / 2 ? 'end' as const : 'start' as const
    const start = anchor === 'end' ? at - 13 - labelWidth : at + 13
    let row = rowEnds.findIndex((end) => end < start - 4)
    if (row < 0 && rowEnds.length < 3) row = rowEnds.length
    if (row < 0) return []
    rowEnds[row] = start + labelWidth
    return [{ x: anchor === 'end' ? at - 13 : at + 13, row, anchor, priceJpy: p.priceJpy, outlierText: p.outlier !== null }]
  })
  const top = TOP + Math.max(0, rowEnds.length - 1) * LABEL_ROW
  const bottom = height - BOTTOM
  const y = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top)

  const offLabels: OffLabel[] = placed.map(({ row, ...label }) => ({ ...label, y: 17 + row * LABEL_ROW }))
  let lowEnd = -Infinity
  for (const p of all.filter((p) => p.priceJpy < min).sort((a, b) => a.soldOn.localeCompare(b.soldOn))) {
    const at = x(p.soldOn)
    const anchor = at > (left + right) / 2 ? 'end' as const : 'start' as const
    const start = anchor === 'end' ? at - 13 - labelWidth : at + 13
    if (start < lowEnd + 4) continue
    lowEnd = start + labelWidth
    offLabels.push({ x: anchor === 'end' ? at - 13 : at + 13, y: bottom - 4, anchor, priceJpy: p.priceJpy, outlierText: p.outlier !== null })
  }

  const series = data.series.map((s) => {
    const points = s.points.map((p): PlotPoint => {
      const off = p.priceJpy > max ? 'top' : p.priceJpy < min ? 'bottom' : null
      return { ...p, grade: s.grade, x: x(p.soldOn), y: off === 'top' ? 12 : off === 'bottom' ? bottom - 8 : y(p.priceJpy), off }
    })
    // The end label sits beside the newest sale that is on the axis.
    const end = points.findLast((p) => p.off === null)
    return {
      grade: s.grade,
      points,
      line: s.line.map((m) => `${x(m.on).toFixed(1)},${y(m.medianJpy).toFixed(1)}`).join(' '),
      endY: end ? end.y : null,
    }
  })
  // Two end labels must not sit on top of each other.
  const [a, b] = series
  if (a?.endY != null && b?.endY != null && Math.abs(a.endY - b.endY) < 15) {
    const middle = (a.endY + b.endY) / 2
    const up = a.endY <= b.endY ? a : b
    const down = up === a ? b : a
    up.endY = middle - 8
    down.endY = middle + 8
  }

  return {
    width,
    height,
    left,
    right,
    top,
    bottom,
    yTicks: ticks.map((value) => ({ value, y: y(value) })),
    xTicks: dateTicks(from, data.to, right - left).map((t) => ({ x: xOfDay(t.day), label: t.label })),
    series,
    points: series.flatMap((s) => s.points).sort((p, q) => p.soldOn.localeCompare(q.soldOn) || p.x - q.x),
    offLabels,
  }
}

/** The sale closest horizontally to the pointer; the closer one vertically among equals. */
export function nearestPoint(points: readonly PlotPoint[], x: number, y: number): PlotPoint | null {
  let best: PlotPoint | null = null
  for (const p of points) {
    if (!best) {
      best = p
      continue
    }
    const d = Math.abs(p.x - x) - Math.abs(best.x - x)
    if (d < 0 || (d === 0 && Math.abs(p.y - y) < Math.abs(best.y - y))) best = p
  }
  return best
}
