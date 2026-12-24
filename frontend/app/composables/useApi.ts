import type { ApiEnvelope, ApiErrorCode, ApiFailure, ApiMeta } from '~/types/api'
import type { SiteState } from './useSite'

export interface ApiRequestOptions {
  method?: 'GET' | 'POST'
  body?: Record<string, unknown> | FormData
  headers?: Record<string, string>
}

export type ApiResult<T> =
  | { ok: true, meta: ApiMeta, data: T }
  | { ok: false, error: ApiFailure }

function toFailure(cause: unknown): ApiFailure {
  const { response } = cause as { response?: { status: number, _data?: unknown } }
  const body = (response?._data as { error?: { code?: ApiErrorCode, details?: unknown[] } } | undefined)?.error
  return { code: body?.code ?? 'UNAVAILABLE', status: response?.status ?? 0, details: body?.details ?? [] }
}

/**
 * Calls `/api/v1{path}` and never throws. Call this composable in setup, then use the function anywhere
 * (event handlers included). The server talks to the backend directly and forwards the visitor's cookie.
 */
export function useApiClient() {
  const base = import.meta.server ? useRuntimeConfig().backendUrl.replace(/\/+$/, '') : ''
  const forwarded = import.meta.server ? useRequestHeaders(['cookie']) : {}
  const nuxtApp = useNuxtApp()
  const site = useSiteState()

  return async function request<T>(path: string, options: ApiRequestOptions = {}): Promise<ApiResult<T>> {
    try {
      // 204 (logout) has no body.
      const body = await $fetch<ApiEnvelope<T> | undefined>(`${base}/api/v1${path}`, {
        ...options,
        headers: { ...forwarded, ...options.headers },
        retry: 0,
      })
      const answer = body || { meta: { isDemo: false, today: '' }, data: undefined as T }
      // Not during hydration: the client's first render must equal the server's.
      if (import.meta.client && !nuxtApp.isHydrating && body) rememberMeta(site.value, body.meta)
      return { ok: true, meta: answer.meta, data: answer.data }
    }
    catch (cause) {
      return { ok: false, error: toFailure(cause) }
    }
  }
}

function rememberMeta(site: SiteState, meta: ApiMeta) {
  site.today = meta.today
  site.isDemo = meta.isDemo
}

/**
 * SSR-ready GET. `path` may be reactive ('/cards?…'). While the next answer loads, or when it fails,
 * `data` keeps the last good one (dim it with `pending`). Errors are values: check `error.code`.
 * `await` it when the page cannot render without the answer (e.g. to send a 404).
 */
export function useApi<T>(path: MaybeRefOrGetter<string>) {
  const request = useApiClient()
  const state = useAsyncData(
    computed(() => `api:${toValue(path)}`),
    () => request<T>(toValue(path)),
    { lazy: true, deep: false },
  )

  let last: Extract<ApiResult<T>, { ok: true }> | null = null
  const good = computed(() => {
    const result = state.data.value
    if (result?.ok) last = result
    return last
  })
  const api = {
    data: computed(() => good.value?.data ?? null),
    meta: computed(() => good.value?.meta ?? null),
    error: computed(() => (state.data.value && !state.data.value.ok ? state.data.value.error : null)),
    pending: computed(() => state.status.value === 'pending' || state.status.value === 'idle'),
    refresh: () => state.refresh(),
  }
  return Object.assign(state.then(() => api), api)
}
