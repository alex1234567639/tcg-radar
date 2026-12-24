/**
 * For a link or suggestion that replaces the page. Whoever leaves names the element; the page (or the
 * part of it that waits for data) claims it once it is on screen. Page hooks fire too early for that.
 */
export function useFocusOnArrival() {
  const router = useRouter()
  const wanted = useState<{ path: string, selector: string } | null>('focusOnArrival', () => null)

  /** Call in setup of the component that renders the target. */
  function claim() {
    onMounted(() => {
      if (wanted.value?.path !== router.currentRoute.value.path) return
      moveFocus(document.querySelector<HTMLElement>(wanted.value.selector), { preventScroll: true })
      wanted.value = null
    })
  }
  function request(to: string, selector: string) {
    // Staying on the same page renders nothing new, and the focus stays where it is.
    const { path } = router.resolve(to)
    wanted.value = path === router.currentRoute.value.path ? null : { path, selector }
  }
  return { claim, request }
}
