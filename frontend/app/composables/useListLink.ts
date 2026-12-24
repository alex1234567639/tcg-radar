import { serializeListQuery, parseListQuery } from '#core/list-query.ts'
import type { ListQuery } from '#core/list-query.ts'

/** Localised /cards URL in canonical form. */
export function useListLink() {
  const localePath = useLocalePath()
  return (query: Partial<ListQuery> = {}): string => {
    const search = serializeListQuery({ ...parseListQuery('').query, ...query })
    return `${localePath('/cards')}${search ? `?${search}` : ''}`
  }
}
