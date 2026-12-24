import { isLongEnoughToSuggest } from '#core/search.ts'
import type { SuggestionData } from '~/types/api'

export const SUGGEST_DELAY_MS = 200

/** Suggestions for what is being typed: waits for a pause, and only the newest answer is used. */
export function useSuggestions() {
  const request = useApiClient()
  const result = shallowRef<{ keyword: string, data: SuggestionData } | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest = 0

  function cancel() {
    clearTimeout(timer)
    latest++
  }
  function ask(text: string) {
    cancel()
    const keyword = text.trim()
    if (!isLongEnoughToSuggest(keyword)) {
      result.value = null
      return
    }
    const mine = latest
    timer = setTimeout(async () => {
      const answer = await request<SuggestionData>(`/search/suggestions?q=${encodeURIComponent(keyword)}`)
      if (mine === latest) result.value = answer.ok ? { keyword, data: answer.data } : null
    }, SUGGEST_DELAY_MS)
  }
  function reset() {
    cancel()
    result.value = null
  }
  onScopeDispose(cancel)

  return { result, ask, cancel, reset }
}
