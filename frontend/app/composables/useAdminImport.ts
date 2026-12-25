import type { ApiFailure, FieldError } from '~/types/api'

export interface FileProblem { line: number, code: string, column: string | null }

export interface AdminImportOptions<T = unknown> {
  path: string
  /** What is sent besides the file. Null: not chosen yet. */
  fields?: () => Record<string, string | null>
  /** Sent with the import on top of `fields`: what the check answered that has to go back. */
  proof?: (checked: T) => Record<string, string>
  /** `recheck`: the check no longer holds. After any other failure it does, and can be sent again as it is. */
  /** `redo`: check the file again at once, and show `text` beside the new result. */
  explain: (error: ApiFailure) => { text: string, recheck?: boolean, redo?: boolean }
  /** After every attempt to write, whether or not it worked. */
  sent?: () => void
  /** After a successful write. */
  finished?: () => void
}

/** Choose a file, check it, then import exactly what was checked. Call in setup. */
export function useAdminImport<T>({ path, fields = () => ({}), proof, explain, sent, finished }: AdminImportOptions<T>) {
  const { call } = useAdminApi()
  const file = shallowRef<File | null>(null)
  const busy = ref<'check' | 'import' | null>(null)
  const checked = shallowRef<T | null>(null)
  const done = shallowRef<T | null>(null)
  const errors = ref<FieldError[]>([])
  const fileProblems = ref<FileProblem[]>([])
  const failure = ref<string | null>(null)
  const input = useTemplateRef<HTMLInputElement>('input')
  const resultHeading = useTemplateRef<HTMLElement>('resultHeading')
  const failureEl = useTemplateRef<HTMLElement>('failureEl')
  onRelogin(() => {
    if (failure.value === EXPIRED_TEXT) failure.value = RELOGGED_TEXT
  })

  let latest = 0
  function reset() {
    latest++
    busy.value = null
    checked.value = null
    done.value = null
    errors.value = []
    fileProblems.value = []
    failure.value = null
  }
  function choose(event: Event) {
    reset()
    file.value = (event.target as HTMLInputElement).files?.[0] ?? null
  }

  async function send(dryRun: boolean) {
    if (busy.value) return
    const chosen = file.value
    const sending = fields()
    const proven = !dryRun && checked.value ? proof?.(checked.value) : undefined
    if (dryRun) reset()
    if (!chosen) errors.value.push({ field: 'file', code: 'MISSING_VALUE', value: null })
    for (const [field, value] of Object.entries(sending)) {
      if (value === null) errors.value.push({ field, code: 'MISSING_VALUE', value: null })
    }
    if (!chosen || errors.value.length) {
      document.getElementById(`f-${errors.value[0]!.field}`)?.focus()
      return
    }
    if (chosen.size > MAX_CSV_BYTES) {
      failure.value = failureText({ code: 'FILE_TOO_LARGE', status: 413, details: [] })
      await nextTick()
      failureEl.value?.focus()
      return
    }
    const mine = ++latest
    failure.value = null
    busy.value = dryRun ? 'check' : 'import'
    const body = new FormData()
    for (const [field, value] of Object.entries(sending)) body.append(field, value!)
    for (const [field, value] of Object.entries(proven ?? {})) body.append(field, value)
    body.append('dryRun', String(dryRun))
    body.append('file', chosen)
    const answer = await call<T>(path, { method: 'POST', body })
    if (!dryRun) sent?.()
    if (mine !== latest) return
    busy.value = null
    if (answer.ok) {
      checked.value = dryRun ? answer.data : null
      if (!dryRun) {
        done.value = answer.data
        file.value = null
        if (input.value) input.value.value = ''
        finished?.()
      }
    }
    else if (answer.error.code === 'VALIDATION_FAILED') {
      checked.value = null
      const details = answer.error.details as (FieldError | FileProblem)[]
      fileProblems.value = details.filter((d): d is FileProblem => 'line' in d)
      errors.value = details.filter((d): d is FieldError => 'field' in d)
    }
    else {
      const { text, recheck, redo } = explain(answer.error)
      if (recheck || redo) checked.value = null
      failure.value = text
      if (redo) {
        await send(true)
        // A check that failed has said why itself.
        if (!checked.value) return
        failure.value = text
      }
    }
    await nextTick()
    ;(failureEl.value ?? resultHeading.value)?.focus()
  }
  const errorOf = (field: string) => {
    const found = errors.value.find((e) => e.field === field)
    return found ? fieldErrorText(found) : null
  }
  return { file, busy, checked, done, fileProblems, failure, reset, choose, send, errorOf }
}
