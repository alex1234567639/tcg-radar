import type { AdminMe, ApiFailure } from '~/types/api'
import type { ApiRequestOptions, ApiResult } from './useApi'

/** The public API only reads; replacing and deleting exist in the back office alone. */
type AdminRequestOptions = Omit<ApiRequestOptions, 'method'> & { method?: 'GET' | 'POST' | 'PUT' | 'DELETE' }

export interface AdminSession {
  status: 'checking' | 'in' | 'out' | 'unconfigured' | 'unavailable'
  me: AdminMe | null
  /** The session ended while a page was open. The page stays, so nothing typed is lost. */
  expired: boolean
  pendingReviews: number | null
}

export const useAdminSession = () =>
  useState<AdminSession>('adminSession', () => ({ status: 'checking', me: null, expired: false, pendingReviews: null }))

/** Call in setup. `call` never throws, adds the CSRF token to writes and notices an ended session. */
export function useAdminApi() {
  const request = useApiClient()
  const session = useAdminSession()

  async function identify(): Promise<void> {
    let answer = await request<AdminMe>('/admin/me')
    // 403 means "not configured" or "no longer the administrator". The latter deletes the session, so
    // asking again gives 401.
    if (!answer.ok && answer.error.status === 403) answer = await request<AdminMe>('/admin/me')
    if (answer.ok) {
      Object.assign(session.value, { status: 'in', me: answer.data, expired: false })
      return
    }
    const { status } = answer.error
    if (session.value.status === 'in') {
      if (status === 401 || status === 403) session.value.expired = true
      return
    }
    session.value.status = status === 401 ? 'out' : status === 403 ? 'unconfigured' : 'unavailable'
  }

  async function call<T>(path: string, options: AdminRequestOptions = {}): Promise<ApiResult<T>> {
    const send = () => request<T>(path, (options.method ?? 'GET') === 'GET'
      ? options as ApiRequestOptions
      : { ...options as ApiRequestOptions, headers: { ...options.headers, 'X-CSRF-Token': session.value.me?.csrfToken ?? '' } })
    let answer = await send()
    if (!answer.ok && answer.error.status === 403) {
      // Signing in again in another tab replaces the token this page holds.
      const before = session.value.me?.csrfToken
      await identify()
      if (!session.value.expired && session.value.me?.csrfToken !== before) answer = await send()
    }
    if (!answer.ok && answer.error.status === 401) session.value.expired = true
    return answer
  }

  async function countPending(): Promise<void> {
    const answer = await call<{ total: number }>('/admin/reviews?limit=1')
    if (answer.ok) session.value.pendingReviews = answer.data.total
  }

  return { call, identify, countPending }
}

/** For messages about a write that an ended session stopped. */
export function onRelogin(done: () => void) {
  const session = useAdminSession()
  watch(() => session.value.expired, (expired) => {
    if (!expired) done()
  })
}

/** Client-side GET that keeps the last good answer while the next one loads or fails. */
export function useAdminGet<T>(path: MaybeRefOrGetter<string>) {
  const { call } = useAdminApi()
  const session = useAdminSession()
  const data = shallowRef<T | null>(null)
  const error = shallowRef<ApiFailure | null>(null)
  const pending = ref(true)
  let latest = 0

  async function refresh(): Promise<void> {
    const mine = ++latest
    pending.value = true
    const answer = await call<T>(toValue(path))
    if (mine !== latest) return
    pending.value = false
    error.value = answer.ok ? null : answer.error
    if (answer.ok) data.value = answer.data
  }
  watch(() => toValue(path), refresh, { immediate: true })
  watch(() => session.value.expired, (expired) => {
    if (!expired && error.value) refresh()
  })
  return { data, error, pending, refresh }
}

/** Client only. Saves text as a file. */
export function downloadCsv(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The card list as it was last looked at, filters and page included, for the way back. */
export const useCardListAddress = () => useState('adminCardList', () => '/admin/cards')
/** Said once on the card list, about something done on the page before. */
export const useCardFlash = () => useState<string | null>('adminCardFlash', () => null)

/** The same two for the list of sales. */
export const useSaleListAddress = () => useState('adminSaleList', () => '/admin/sales')
export const useSaleFlash = () => useState<string | null>('adminSaleFlash', () => null)

/** Listings pasted and not sent yet. In memory only: a reload drops them. */
export const usePasteDraft = () => useState('adminPasteDraft', emptyPasteDraft)
export function useUnsentPaste() {
  const draft = usePasteDraft()
  return computed(() => draft.value.rows.filter(isOpen).length)
}
