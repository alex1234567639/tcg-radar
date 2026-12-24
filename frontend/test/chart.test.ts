import assert from 'node:assert/strict'
import test from 'node:test'
import { chartHeight, chartLayout, dateTicks, nearestPoint, priceTicks, tickLabel } from '../app/utils/chart.ts'
import type { ChartData } from '../app/types/api.ts'

const point = (saleId: string, soldOn: string, priceJpy: number, outlier: 'high' | 'low' | null = null) =>
  ({ saleId, soldOn, priceJpy, platform: { id: 'demo', name: 'Demo' }, outlier })

const data: ChartData = {
  from: '2026-06-29',
  to: '2026-12-25',
  lineUnit: 'month',
  series: [{
    grade: 'PSA-10',
    points: [point('1', '2026-07-01', 155000), point('2', '2026-10-01', 395000, 'high'), point('3', '2026-12-20', 198000), point('4', '2026-12-22', 20000, 'low')],
    line: [],
  }],
}

test('heights follow the width', () => {
  assert.deepEqual([chartHeight(330), chartHeight(439), chartHeight(440), chartHeight(659), chartHeight(660)], [250, 250, 290, 290, 330])
})

test('price ticks are round and cover the values', () => {
  assert.deepEqual(priceTicks([138000, 198000]), [120000, 140000, 160000, 180000, 200000])
  const flat = priceTicks([5000, 5000])
  assert.ok(flat[0]! < 5000 && flat.at(-1)! > 5000)
})

test('tick labels per language', () => {
  assert.equal(tickLabel(120000, 'zh-TW'), '12 萬')
  assert.equal(tickLabel(125000, 'ja'), '12.5万')
  assert.equal(tickLabel(120000, 'en'), '120k')
  assert.equal(tickLabel(8000, 'zh-TW'), '8,000')
})

test('outliers do not set the scale and sit on the edges', () => {
  const layout = chartLayout(data, 330, 'zh-TW')
  assert.ok(layout.yTicks.at(-1)!.value < 395000 && layout.yTicks[0]!.value > 20000)
  const [, high, , low] = layout.series[0]!.points
  assert.equal(high!.off, 'top')
  assert.equal(low!.off, 'bottom')
  assert.deepEqual(layout.offLabels.map((o) => o.priceJpy), [395000, 20000])
  for (const p of layout.points) assert.ok(p.x >= layout.left && p.x <= layout.right)
})

test('date ticks never crowd', () => {
  assert.equal(dateTicks('2026-12-19', '2026-12-25', 240).at(-1)!.label, '12/25')
  assert.ok(dateTicks('2024-08-01', '2026-12-25', 230).length <= 4)
  assert.equal(dateTicks('2026-06-29', '2026-12-25', 600)[0]!.label, '7/1')
})

test('the nearest sale is chosen by horizontal distance', () => {
  const { points } = chartLayout(data, 330, 'zh-TW')
  assert.equal(nearestPoint(points, points[0]!.x + 3, 999)!.saleId, '1')
  assert.equal(nearestPoint(points, 9999, 0)!.saleId, '4')
  assert.equal(nearestPoint([], 0, 0), null)
})

test('a small step gets enough decimals for every tick to read differently', () => {
  const ticks = priceTicks([21200, 21300])
  for (const [locale, expected] of [
    ['zh-TW', ['2.12 萬', '2.125 萬', '2.13 萬']],
    ['ja', ['2.12万', '2.125万', '2.13万']],
    ['en', ['21.2k', '21.25k', '21.3k']],
  ] as const) assert.deepEqual(ticks.map((v) => tickLabel(v, locale)), [...expected])

  for (const locale of ['zh-TW', 'ja', 'en']) {
    for (const prices of [[21200, 21210], [999_990, 1_000_020], [9990, 10_020], [1_234_500, 1_234_600], [5000, 5000]]) {
      const labels = priceTicks(prices).map((v) => tickLabel(v, locale))
      assert.equal(new Set(labels).size, labels.length, `${locale} ${labels.join()}`)
    }
  }
})
