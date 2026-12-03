import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'

import { i18n } from '@/i18n'
import type { MoonrakerWebcam } from '@/services/moonraker/types'
import { useAvailabilityStore } from '@/stores/availability'
import { useConfirmationsStore } from '@/stores/confirmations'
import { useMoonrakerStore } from '@/stores/moonraker'
import { usePrinterStore } from '@/stores/printer'
import { useWebcamsStore } from '@/stores/webcams'
import CameraView from '@/views/CameraView.vue'

enableAutoUnmount(afterEach)

beforeAll(() => {
  // jsdom ships <dialog> without its modal methods; see SettingsView.spec.ts.
  const dialogPrototype = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>
  if (typeof dialogPrototype.showModal !== 'function') {
    dialogPrototype.showModal = function showModal(this: HTMLDialogElement): void {
      this.open = true
    }
    dialogPrototype.close = function close(this: HTMLDialogElement): void {
      this.open = false
    }
  }
})

/** The tile's streamers need a browser; the page only decides which tiles run. */
const CameraTileStub = defineComponent({
  name: 'CameraTile',
  props: ['camera', 'selected', 'fit'],
  setup(props) {
    return () =>
      h('div', {
        class: 'camera-tile',
        'data-name': props.camera.name,
        'data-selected': String(props.selected),
        'data-fit': props.fit,
      })
  },
})

function webcam(name: string, enabled = true): MoonrakerWebcam {
  return {
    uid: `uid-${name}`,
    name,
    service: 'mjpegstreamer',
    enabled,
    stream_url: '/webcam/?action=stream',
    snapshot_url: '/webcam/?action=snapshot',
  }
}

let pinia: Pinia

function mountView(cameras: MoonrakerWebcam[]) {
  useWebcamsStore(pinia).webcams = cameras
  return mount(CameraView, {
    global: { plugins: [i18n, pinia], stubs: { CameraTile: CameraTileStub } },
    attachTo: document.body,
  })
}

function tiles(view: ReturnType<typeof mountView>) {
  return view.findAll('.camera-tile').map((tile) => ({
    name: tile.attributes('data-name'),
    selected: tile.attributes('data-selected') === 'true',
    hidden: tile.classes('camera-tile--hidden'),
    fit: tile.attributes('data-fit'),
  }))
}

function tab(view: ReturnType<typeof mountView>, label: string) {
  const button = view.findAll('.camera-tabs button').find((item) => item.text() === label)
  if (!button) throw new Error(`no tab ${label}`)
  return button
}

beforeEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  document.body.innerHTML = ''
  pinia = createPinia()
  setActivePinia(pinia)
  useMoonrakerStore(pinia).connectionPhase = 'connected'
  useAvailabilityStore(pinia).moonrakerConnected({ klippy_connected: true, klippy_state: 'ready' })
})

describe('Camera view', () => {
  it('shows one camera without a switcher', () => {
    const view = mountView([webcam('Chamber'), webcam('Spare', false)])
    expect(view.find('.camera-tabs').exists()).toBe(false)
    expect(tiles(view)).toEqual([
      { name: 'Chamber', selected: true, hidden: false, fit: 'contain' },
    ])
  })

  it('runs only the chosen camera and keeps the others mounted', async () => {
    const view = mountView([webcam('Chamber'), webcam('Nozzle')])
    await tab(view, 'Nozzle').trigger('click')

    expect(tiles(view)).toEqual([
      { name: 'Chamber', selected: false, hidden: true, fit: 'contain' },
      { name: 'Nozzle', selected: true, hidden: false, fit: 'contain' },
    ])
    expect(tab(view, 'Nozzle').attributes('aria-current')).toBe('true')
  })

  it('shows every camera at once, cropped to one shape, under All cameras', async () => {
    const view = mountView([webcam('Chamber'), webcam('Nozzle'), webcam('Bed')])
    await tab(view, 'All cameras').trigger('click')

    expect(tiles(view).every((tile) => tile.selected && !tile.hidden && tile.fit === 'cover')).toBe(
      true,
    )
    const grid = view.get('.camera-page__grid')
    expect(grid.attributes('style')).toContain('--camera-columns: 2')
    expect(grid.attributes('style')).toContain('--camera-rows: 2')
  })

  it('remembers the choice for the next visit', async () => {
    const first = mountView([webcam('Chamber'), webcam('Nozzle')])
    await tab(first, 'Nozzle').trigger('click')
    first.unmount()

    const second = mountView([webcam('Chamber'), webcam('Nozzle')])
    expect(tiles(second).find((tile) => tile.selected)?.name).toBe('Nozzle')
  })

  it('says why there is nothing to watch', () => {
    const view = mountView([webcam('Chamber', false)])
    expect(view.find('.camera-tile').exists()).toBe(false)
    expect(view.text()).toContain('Every camera is switched off')
  })

  it('asks before pausing from the page, and stops asking once told to', async () => {
    const printer = usePrinterStore(pinia)
    printer.printStats.state = 'printing'
    printer.printStats.filename = 'benchy.gcode'
    const pause = vi.spyOn(printer, 'pausePrint').mockResolvedValue(true)
    const view = mountView([webcam('Chamber')])
    const pauseButton = () => view.findAll('.camera-job button').find((b) => b.text() === 'Pause')!

    await pauseButton().trigger('click')
    expect(pause).not.toHaveBeenCalled()
    expect(document.querySelector('dialog[open]')).not.toBeNull()

    useConfirmationsStore(pinia).setSkip('cameraPausePrint', true)
    await flushPromises()
    await pauseButton().trigger('click')
    expect(pause).toHaveBeenCalledTimes(1)
  })
})
