import { onBeforeUnmount, onMounted, ref, watch, type Ref, type WatchSource } from 'vue'

/*
 * How far a scroll has to keep going one way before the bar answers it. A
 * finger resting on a scrolled page still reports a pixel or two each way, and
 * a bar answering those would flicker in and out under the reader's thumb.
 */
export const MOBILE_NAVIGATION_SCROLL_THRESHOLD_PX = 8

const narrowQuery = '(max-width: 63.999rem)'
const sidewaysPhoneQuery =
  '(max-width: 63.999rem) and (max-height: 31.25rem) and (orientation: landscape)'

/**
 * The portrait phone shell's scroll-linked chrome. The header overlays the top
 * of the page and is moved up by exactly as far as the page has scrolled, so
 * it leaves with the content rather than staying pinned; the floating
 * navigation bar steps out of the way while the reader scrolls down and comes
 * back as soon as they scroll up.
 *
 * Only a `.standard-page` shell's own scroll counts. A workspace page does not
 * scroll as a whole, and a list or transcript scrolling inside a page is not
 * the page moving.
 *
 * @param content - `.app-content`; it observes page scrolls and carries the
 *   header's measured height as `--app-header-measured-size`.
 * @param header - The global header; it carries `--app-header-scroll-offset`.
 * @param resetSource - Changes whenever a new page is mounted at its top.
 */
export function useMobileChromeScroll(
  content: Ref<HTMLElement | null>,
  header: Ref<HTMLElement | null>,
  resetSource: WatchSource<unknown>,
) {
  const isNavigationHidden = ref(false)

  let headerHeight = 0
  let lastShell: HTMLElement | null = null
  let lastTop = 0
  let travel = 0
  let narrow: MediaQueryList | undefined
  let sideways: MediaQueryList | undefined
  let resizeObserver: ResizeObserver | undefined
  let observedContent: HTMLElement | null = null

  function isActive(): boolean {
    return Boolean(narrow?.matches) && !sideways?.matches
  }

  function setHeaderOffset(px: number): void {
    header.value?.style.setProperty('--app-header-scroll-offset', `${px}px`)
  }

  function reset(): void {
    isNavigationHidden.value = false
    lastShell = null
    travel = 0
    setHeaderOffset(0)
  }

  function onScroll(event: Event): void {
    const shell = event.target
    if (!isActive() || !(shell instanceof HTMLElement)) return
    if (!shell.classList.contains('standard-page')) return
    // The outgoing page of a route crossfade is still in the document.
    if (shell.closest('.route-view-leave-active')) return

    // Clamped to the real range: an elastic overscroll at either end bounces
    // back, and that rebound would otherwise read as the reader turning round.
    const maxTop = Math.max(shell.scrollHeight - shell.clientHeight, 0)
    const top = Math.min(Math.max(shell.scrollTop, 0), maxTop)
    setHeaderOffset(Math.min(top, headerHeight))

    if (shell !== lastShell) {
      lastShell = shell
      lastTop = top
      travel = 0
      return
    }

    const delta = top - lastTop
    lastTop = top
    if (delta === 0) return
    travel = Math.sign(delta) === Math.sign(travel) ? travel + delta : delta

    if (top === 0 || travel <= -MOBILE_NAVIGATION_SCROLL_THRESHOLD_PX) {
      isNavigationHidden.value = false
    } else if (travel >= MOBILE_NAVIGATION_SCROLL_THRESHOLD_PX) {
      isNavigationHidden.value = true
    }
  }

  function onMediaChange(): void {
    if (!isActive()) reset()
  }

  function measureHeader(): void {
    const element = header.value
    if (!element) return
    headerHeight = element.offsetHeight
    content.value?.style.setProperty('--app-header-measured-size', `${headerHeight}px`)
  }

  onMounted(() => {
    narrow = window.matchMedia?.(narrowQuery)
    sideways = window.matchMedia?.(sidewaysPhoneQuery)
    narrow?.addEventListener('change', onMediaChange)
    sideways?.addEventListener('change', onMediaChange)

    observedContent = content.value
    observedContent?.addEventListener('scroll', onScroll, { capture: true, passive: true })

    measureHeader()
    if (typeof ResizeObserver !== 'undefined' && header.value) {
      resizeObserver = new ResizeObserver(measureHeader)
      resizeObserver.observe(header.value)
    }
  })

  onBeforeUnmount(() => {
    narrow?.removeEventListener('change', onMediaChange)
    sideways?.removeEventListener('change', onMediaChange)
    observedContent?.removeEventListener('scroll', onScroll, { capture: true })
    resizeObserver?.disconnect()
  })

  watch(resetSource, reset)

  return { isNavigationHidden }
}
