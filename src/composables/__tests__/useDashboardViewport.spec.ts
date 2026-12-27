import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'

import { dashboardViewportForWidth, useDashboardViewport } from '@/composables/useDashboardViewport'

function setWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  window.dispatchEvent(new Event('resize'))
}

function setFullscreenElement(element: Element | null): void {
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: element })
  document.dispatchEvent(new Event('fullscreenchange'))
}

describe('dashboard viewport', () => {
  it('selects mobile, tablet, and desktop profiles at stable breakpoints', () => {
    expect(dashboardViewportForWidth(320)).toBe('mobile')
    expect(dashboardViewportForWidth(639)).toBe('mobile')
    expect(dashboardViewportForWidth(640)).toBe('tablet')
    expect(dashboardViewportForWidth(1023)).toBe('tablet')
    expect(dashboardViewportForWidth(1024)).toBe('desktop')
  })

  describe('while something is fullscreen', () => {
    afterEach(() => {
      setFullscreenElement(null)
      setWidth(1024)
    })

    it('keeps the layout through a rotation and catches up when fullscreen ends', async () => {
      setWidth(390)
      const wrapper = mount(
        defineComponent({
          setup() {
            const { viewport } = useDashboardViewport()
            return () => h('p', viewport.value)
          },
        }),
      )
      expect(wrapper.vm.$el.textContent).toBe('mobile')

      setFullscreenElement(document.body)
      setWidth(844)
      await wrapper.vm.$nextTick()
      expect(wrapper.vm.$el.textContent).toBe('mobile')

      setFullscreenElement(null)
      await wrapper.vm.$nextTick()
      expect(wrapper.vm.$el.textContent).toBe('tablet')
      wrapper.unmount()
    })

    it('keeps following the width while the whole application is fullscreen', async () => {
      setWidth(390)
      const wrapper = mount(
        defineComponent({
          setup() {
            const { viewport } = useDashboardViewport()
            return () => h('p', viewport.value)
          },
        }),
      )

      setFullscreenElement(document.documentElement)
      setWidth(844)
      await wrapper.vm.$nextTick()
      expect(wrapper.vm.$el.textContent).toBe('tablet')
      wrapper.unmount()
    })
  })
})
