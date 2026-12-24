// Where focus goes when the control that had it disappears.
let byPointer = false

/** Remembers how the visitor is acting; called once by plugins/focus.client.ts. */
export function watchInput(): void {
  addEventListener('keydown', () => (byPointer = false), true)
  addEventListener('pointerdown', () => (byPointer = true), true)
}

/**
 * Focuses a control, or a heading or row (made focusable here). After a click or tap no ring is drawn:
 * the browser would draw one whenever the focus comes from a text box.
 */
export function moveFocus(el: HTMLElement | null | undefined, options?: FocusOptions): void {
  if (!el) return
  if (!el.matches('a[href], button, input, select, textarea, [tabindex]')) el.tabIndex = -1
  if (byPointer) {
    el.dataset.quiet = ''
    el.addEventListener('blur', () => delete el.dataset.quiet, { once: true })
  }
  el.focus(options)
}
