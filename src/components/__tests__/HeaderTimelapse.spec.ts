import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import HeaderTimelapse from '@/components/HeaderTimelapse.vue'
import { i18n } from '@/i18n'
import { useServerCapabilitiesStore } from '@/stores/serverCapabilities'
import { readTimelapseSettings, useTimelapseRecordingStore } from '@/stores/timelapseRecording'

function setup(components: string[] | null) {
  const capabilities = useServerCapabilitiesStore()
  if (components) capabilities.applyServerInfo({ components })
  const recording = useTimelapseRecordingStore()
  const start = vi.spyOn(recording, 'start').mockImplementation(() => undefined)
  const stop = vi.spyOn(recording, 'stop').mockImplementation(() => undefined)
  const wrapper = mount(HeaderTimelapse, {
    global: { plugins: [i18n], stubs: { transition: false } },
  })
  return { capabilities, recording, start, stop, wrapper }
}

describe('HeaderTimelapse', () => {
  beforeEach(() => {
    window.localStorage.clear()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('renders nothing and polls nothing when the component is not loaded', () => {
    const { wrapper, start } = setup(['history'])
    expect(wrapper.find('.header-timelapse').exists()).toBe(false)
    expect(start).not.toHaveBeenCalled()
  })

  it('renders nothing before server.info has named any component', () => {
    const { wrapper, start } = setup(null)
    expect(wrapper.find('.header-timelapse').exists()).toBe(false)
    expect(start).not.toHaveBeenCalled()
  })

  it('shows the enabled state with the play glyph', async () => {
    const { wrapper, recording, start } = setup(['timelapse'])
    expect(start).toHaveBeenCalledOnce()
    expect(wrapper.find('.header-timelapse').exists()).toBe(false)

    recording.settings = readTimelapseSettings({ enabled: true })
    await nextTick()

    const pill = wrapper.get('.header-timelapse')
    expect(pill.classes()).toContain('header-timelapse--enabled')
    expect(pill.attributes('aria-label')).toBe('Timelapse enabled')
    expect(pill.text()).toBe('Timelapse enabled')
  })

  it('shows the disabled state with the stop glyph and follows a change', async () => {
    const { wrapper, recording } = setup(['timelapse'])
    recording.settings = readTimelapseSettings({ enabled: false })
    await nextTick()

    const pill = wrapper.get('.header-timelapse')
    expect(pill.classes()).toContain('header-timelapse--disabled')
    expect(pill.attributes('aria-label')).toBe('Timelapse disabled')

    recording.settings = readTimelapseSettings({ enabled: true })
    await nextTick()
    expect(wrapper.get('.header-timelapse').classes()).toContain('header-timelapse--enabled')
  })

  it('releases the recording store when the component goes away or the header unmounts', async () => {
    const { wrapper, capabilities, recording, stop } = setup(['timelapse'])
    recording.settings = readTimelapseSettings({ enabled: true })
    capabilities.applyServerInfo({ components: ['history'] })
    await nextTick()

    expect(stop).toHaveBeenCalledOnce()
    expect(wrapper.find('.header-timelapse').exists()).toBe(false)

    wrapper.unmount()
    expect(stop).toHaveBeenCalledOnce()
  })
})
