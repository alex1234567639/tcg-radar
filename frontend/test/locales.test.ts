import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (code: string) =>
  JSON.parse(readFileSync(new URL(`../i18n/locales/${code}.json`, import.meta.url), 'utf8')) as object

function entries(value: object, prefix = ''): [string, string][] {
  return Object.entries(value).flatMap(([key, v]) =>
    typeof v === 'object' && v !== null ? entries(v, `${prefix}${key}.`) : [[`${prefix}${key}`, String(v)]])
}
const placeholders = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort()

const base = new Map(entries(read('zh-TW')))

for (const code of ['ja', 'en']) {
  test(`${code} has the same keys and placeholders as zh-TW`, () => {
    const other = new Map(entries(read(code)))
    assert.deepEqual([...other.keys()].sort(), [...base.keys()].sort())
    for (const [key, text] of other) assert.deepEqual(placeholders(text), placeholders(base.get(key)!), key)
  })
}
