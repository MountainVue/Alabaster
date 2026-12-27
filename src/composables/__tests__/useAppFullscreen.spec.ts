import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'

import { useAppFullscreen } from '@/composables/useAppFullscreen'

function define(name: string, value: unknown): void {
  Object.defineProperty(document, name, { configurable: true, value })
}

function mountHost() {
  let api!: ReturnType<typeof useAppFullscreen>
  const wrapper = mount(
    defineComponent({
      setup() {
        api = useAppFullscreen()
        return () => h('p')
      },
    }),
  )
  return { api, wrapper }
}

describe('application fullscreen', () => {
  afterEach(() => {
    define('fullscreenEnabled', undefined)
    define('fullscreenElement', null)
    vi.restoreAllMocks()
  })

  it('reports no support where the browser has no element fullscreen', () => {
    define('fullscreenEnabled', undefined)
    const { api, wrapper } = mountHost()
    expect(api.isSupported).toBe(false)
    wrapper.unmount()
  })

  it('puts the document itself fullscreen and leaves it again', async () => {
    define('fullscreenEnabled', true)
    const request = vi.fn(() => {
      define('fullscreenElement', document.documentElement)
      document.dispatchEvent(new Event('fullscreenchange'))
      return Promise.resolve()
    })
    const exit = vi.fn(() => {
      define('fullscreenElement', null)
      document.dispatchEvent(new Event('fullscreenchange'))
      return Promise.resolve()
    })
    document.documentElement.requestFullscreen = request
    document.exitFullscreen = exit

    const { api, wrapper } = mountHost()
    expect(api.isSupported).toBe(true)
    expect(api.isActive.value).toBe(false)

    await api.toggle()
    expect(request).toHaveBeenCalledOnce()
    expect(api.isActive.value).toBe(true)

    await api.toggle()
    expect(exit).toHaveBeenCalledOnce()
    expect(api.isActive.value).toBe(false)
    wrapper.unmount()
  })

  it('swallows a refusal', async () => {
    define('fullscreenEnabled', true)
    document.documentElement.requestFullscreen = vi.fn(() => Promise.reject(new Error('denied')))
    const { api, wrapper } = mountHost()
    await expect(api.toggle()).resolves.toBeUndefined()
    expect(api.isActive.value).toBe(false)
    wrapper.unmount()
  })
})
