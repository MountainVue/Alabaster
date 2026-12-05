import { createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import TimelapseModule from '@/components/dashboard/modules/TimelapseModule.vue'
import { i18n } from '@/i18n'
import { useAvailabilityStore } from '@/stores/availability'
import { useTimelapseStore, type TimelapseVideo } from '@/stores/timelapse'
import { readTimelapseSettings, useTimelapseRecordingStore } from '@/stores/timelapseRecording'

function video(name: string, recordedAt: number, preview: string | null): TimelapseVideo {
  return { name, path: name, size: 1, modified: recordedAt, printName: name, recordedAt, preview }
}

function setup() {
  const pinia = createPinia()
  const timelapse = useTimelapseStore(pinia)
  const recording = useTimelapseRecordingStore(pinia)
  vi.spyOn(timelapse, 'urlFor').mockImplementation((entry) => `http://printer/${entry.path}`)
  vi.spyOn(timelapse, 'previewUrlFor').mockImplementation((entry) =>
    entry.preview ? `http://printer/${entry.preview}` : null,
  )
  const mountModule = () =>
    mount(TimelapseModule, {
      global: { plugins: [pinia, i18n], stubs: { RouterLink: { template: '<a><slot /></a>' } } },
    })
  return { timelapse, recording, mountModule }
}

describe('TimelapseModule', () => {
  it('plays the newest render with its preview as the poster, never autoplaying', () => {
    const { timelapse, mountModule } = setup()
    timelapse.videos = [video('newest.mp4', 200, 'newest.jpg'), video('older.mp4', 100, null)]
    const player = mountModule().find('video')

    expect(player.attributes('src')).toBe('http://printer/newest.mp4')
    expect(player.attributes('poster')).toBe('http://printer/newest.jpg')
    expect(player.attributes('autoplay')).toBeUndefined()
  })

  it('says there is nothing to play rather than drawing an empty player', () => {
    const { mountModule } = setup()
    const wrapper = mountModule()

    expect(wrapper.find('video').exists()).toBe(false)
    expect(wrapper.text()).toContain('No rendered timelapses yet.')
  })

  it('posts each recording choice to the printer as it is made', async () => {
    const { recording, mountModule } = setup()
    recording.settings = readTimelapseSettings({ enabled: true, mode: 'layermacro' })
    const setSetting = vi.spyOn(recording, 'setSetting').mockResolvedValue(true)
    const wrapper = mountModule()
    useAvailabilityStore().transportState = 'connected'
    await wrapper.vm.$nextTick()

    const onTimer = wrapper.findAll('.segmented button').find((b) => b.text() === 'On a timer')
    await onTimer!.trigger('click')
    expect(setSetting).toHaveBeenCalledWith('mode', 'hyperlapse')

    const parking = wrapper
      .findAll('label.check-row')
      .find((row) => row.text() === 'Move the head aside for each frame')!
    await parking.find('input').setValue(true)
    expect(setSetting).toHaveBeenCalledWith('parkhead', true)
  })

  it('disables a choice moonraker.conf holds and says why', () => {
    const { recording, mountModule } = setup()
    recording.settings = readTimelapseSettings({})
    recording.blocked = new Set(['autorender'])
    const wrapper = mountModule()

    const autorender = wrapper
      .findAll('label.check-row')
      .find((row) => row.text() === 'Render when a print ends')!
    expect(autorender.find('input').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Set in moonraker.conf')
  })
})
