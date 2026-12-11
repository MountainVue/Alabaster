import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'

import {
  MOBILE_NAVIGATION_SCROLL_THRESHOLD_PX,
  useMobileChromeScroll,
} from '@/composables/useMobileChromeScroll'

enableAutoUnmount(afterEach)

const headerHeight = 104

let content: HTMLElement
let header: HTMLElement
let shell: HTMLElement
let isNarrow: boolean
let isSidewaysPhone: boolean
const mediaListeners = new Set<() => void>()

function stubMatchMedia(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('orientation: landscape') ? isSidewaysPhone : isNarrow
    },
    addEventListener: (_type: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => mediaListeners.delete(listener),
  }))
}

function scrollShellTo(top: number, target: HTMLElement = shell): void {
  target.scrollTop = top
  target.dispatchEvent(new Event('scroll'))
}

function headerOffset(): string {
  return header.style.getPropertyValue('--app-header-scroll-offset')
}

function setup() {
  const page = ref('/')
  let api!: ReturnType<typeof useMobileChromeScroll>
  mount(
    defineComponent({
      setup() {
        api = useMobileChromeScroll(ref(content), ref(header), () => page.value)
        return () => null
      },
    }),
  )
  return { page, api }
}

function makeScroller(className: string): HTMLElement {
  const element = document.createElement('section')
  element.className = className
  Object.defineProperty(element, 'scrollHeight', { value: 4000, configurable: true })
  Object.defineProperty(element, 'clientHeight', { value: 800, configurable: true })
  element.scrollTop = 0
  return element
}

beforeEach(() => {
  isNarrow = true
  isSidewaysPhone = false
  mediaListeners.clear()
  stubMatchMedia()

  document.body.innerHTML = ''
  content = document.createElement('div')
  header = document.createElement('header')
  Object.defineProperty(header, 'offsetHeight', { value: headerHeight, configurable: true })
  shell = makeScroller('standard-page')
  content.append(header, shell)
  document.body.append(content)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useMobileChromeScroll', () => {
  it('publishes the header height for the shells to pad by', () => {
    setup()
    expect(content.style.getPropertyValue('--app-header-measured-size')).toBe(`${headerHeight}px`)
  })

  it('moves the header up by the page scroll, until it has left entirely', () => {
    setup()
    scrollShellTo(40)
    expect(headerOffset()).toBe('40px')
    scrollShellTo(900)
    expect(headerOffset()).toBe(`${headerHeight}px`)
    scrollShellTo(900 - 600)
    expect(headerOffset()).toBe(`${headerHeight}px`)
    scrollShellTo(10)
    expect(headerOffset()).toBe('10px')
  })

  it('hides the navigation on downward travel and brings it back on upward travel', async () => {
    const { api } = setup()
    scrollShellTo(200)
    scrollShellTo(200 + MOBILE_NAVIGATION_SCROLL_THRESHOLD_PX)
    await nextTick()
    expect(api.isNavigationHidden.value).toBe(true)

    scrollShellTo(200)
    await nextTick()
    expect(api.isNavigationHidden.value).toBe(false)
  })

  it('ignores travel shorter than the threshold', () => {
    const { api } = setup()
    scrollShellTo(200)
    scrollShellTo(200 + MOBILE_NAVIGATION_SCROLL_THRESHOLD_PX - 1)
    expect(api.isNavigationHidden.value).toBe(false)
  })

  it('does not read the rebound of an overscroll at the end as scrolling up', () => {
    const { api } = setup()
    scrollShellTo(3000)
    scrollShellTo(3200)
    expect(api.isNavigationHidden.value).toBe(true)
    // 3200 is the end of the range (4000 - 800); the bounce overshoots and returns.
    scrollShellTo(3260)
    scrollShellTo(3200)
    expect(api.isNavigationHidden.value).toBe(true)
  })

  it('leaves the chrome alone for a scroll inside the page', () => {
    const { api } = setup()
    const list = makeScroller('history-list')
    shell.append(list)
    scrollShellTo(100, list)
    scrollShellTo(600, list)
    expect(api.isNavigationHidden.value).toBe(false)
    expect(headerOffset()).toBe('')
  })

  it('does nothing on a phone held sideways or at desktop widths', () => {
    isSidewaysPhone = true
    const { api } = setup()
    scrollShellTo(100)
    scrollShellTo(600)
    expect(api.isNavigationHidden.value).toBe(false)
    expect(headerOffset()).toBe('')

    isSidewaysPhone = false
    isNarrow = false
    scrollShellTo(900)
    expect(api.isNavigationHidden.value).toBe(false)
  })

  it('restores the chrome when the phone is turned on its side mid-scroll', () => {
    const { api } = setup()
    scrollShellTo(100)
    scrollShellTo(600)
    expect(api.isNavigationHidden.value).toBe(true)

    isSidewaysPhone = true
    mediaListeners.forEach((listener) => listener())
    expect(api.isNavigationHidden.value).toBe(false)
    expect(headerOffset()).toBe('0px')
  })

  it('restores the chrome when a new page opens', async () => {
    const { api, page } = setup()
    scrollShellTo(100)
    scrollShellTo(600)
    expect(api.isNavigationHidden.value).toBe(true)

    page.value = '/history'
    await nextTick()
    expect(api.isNavigationHidden.value).toBe(false)
    expect(headerOffset()).toBe('0px')
  })
})

describe('the shells under an overlaid header', () => {
  const styles = readFileSync(join(process.cwd(), 'src', 'styles', 'components.css'), 'utf8')

  it('pad their top by the overlap wherever they set their top padding', () => {
    const shellTopPadding =
      styles.match(/padding-(?:top|block-start):\s*[^;]*--page-shell-pad-top\)?[^;]*;/g) ?? []
    expect(shellTopPadding.length).toBeGreaterThan(0)
    for (const declaration of shellTopPadding) {
      expect(declaration).toContain('var(--app-header-overlap, 0px)')
    }
  })

  it('cancel the overlap in every sticky offset that cancels the top padding', () => {
    const stickyOffsets = styles.match(/top:\s*calc\(-1 \*[^;]*--page-shell-pad-top[^;]*;/g) ?? []
    expect(stickyOffsets.length).toBeGreaterThan(0)
    for (const declaration of stickyOffsets) {
      expect(declaration).toContain('var(--app-header-overlap, 0px)')
    }
  })
})
