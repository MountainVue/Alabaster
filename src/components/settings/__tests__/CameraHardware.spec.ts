import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import CameraHardware from '@/components/settings/CameraHardware.vue'
import { i18n } from '@/i18n'
import type { OutpostControl, OutpostDevice } from '@/services/outpost/protocol'
import { useAvailabilityStore } from '@/stores/availability'
import { useCameraControlsStore, type ControlWrite } from '@/stores/cameraControls'
import { useOutpostStore } from '@/stores/outpost'

const DEVICE = 'by-id:usb-WNDZ-8M_Lightburn_Camera_200901010001-video-index0'

function int(name: string, value: number, extra: Partial<OutpostControl> = {}): OutpostControl {
  return {
    id: 1,
    name,
    type: 'int',
    section: null,
    minimum: 0,
    maximum: 100,
    step: 1,
    default: value,
    value,
    menu: null,
    flags: [],
    editable: true,
    blocked: null,
    problems: [],
    ...extra,
  }
}

function inactive(control: OutpostControl): OutpostControl {
  return { ...control, editable: false, blocked: 'inactive' }
}

/** The WNDZ-8M's own controls, as `tests/fixtures` in Outpost records them. */
const wndzControls: OutpostControl[] = [
  int('brightness', 0, { minimum: -64, maximum: 64 }),
  int('contrast', 40),
  int('saturation', 64),
  int('hue', 0, { minimum: -180, maximum: 180 }),
  int('white_balance_automatic', 1, { type: 'bool', minimum: null, maximum: null }),
  int('gamma', 300, { minimum: 100, maximum: 500 }),
  int('gain', 64, { maximum: 128 }),
  int('power_line_frequency', 1, {
    type: 'menu',
    maximum: 2,
    menu: [
      { value: 0, label: 'Disabled' },
      { value: 1, label: '50 Hz' },
      { value: 2, label: '60 Hz' },
    ],
  }),
  inactive(int('white_balance_temperature', 4600, { minimum: 2800, maximum: 6500, step: 10 })),
  int('sharpness', 90),
  int('backlight_compensation', 0, { maximum: 2 }),
  int('auto_exposure', 3, {
    type: 'menu',
    maximum: 3,
    menu: [
      { value: 1, label: 'Manual Mode' },
      { value: 3, label: 'Aperture Priority Mode' },
    ],
  }),
  inactive(int('exposure_time_absolute', 166, { minimum: 50, maximum: 10000 })),
  int('exposure_dynamic_framerate', 0, { type: 'bool', minimum: null, maximum: null }),
  inactive(int('focus_absolute', 68, { maximum: 800 })),
  int('focus_automatic_continuous', 1, { type: 'bool', minimum: null, maximum: null }),
  int('privacy', 0, { type: 'bool', editable: false, blocked: 'read_only' }),
]

const wndz: OutpostDevice = {
  id: DEVICE,
  identity: 'by-id',
  node: '/dev/video0',
  name: 'Lightburn Camera: Lightburn Cam',
  driver: 'uvcvideo',
  bus_info: 'usb-xhci-hcd.0-1',
  by_id: null,
  by_path: null,
  usb: null,
  shared_serial: false,
}

function setup(
  options: { devices?: OutpostDevice[]; link?: string | null; hidden?: string[] } = {},
) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAvailabilityStore().moonrakerConnected({ klippy_connected: true, klippy_state: 'ready' })
  const outpost = useOutpostStore()
  outpost.info = {
    name: 'outpost',
    version: '0.1.0',
    protocol: 1,
    instance: 'a',
    started_at: 0,
    features: [],
    methods: [],
  }
  const store = useCameraControlsStore()
  store.devices = options.devices ?? [wndz]
  store.devicesLoaded = true
  store.controls[DEVICE] = {
    payload: {
      device: DEVICE,
      revision: 1,
      observed_at: 0,
      controls: wndzControls,
      diagnostics: [],
    },
    stale: false,
    reason: null,
  }
  const release = vi.fn()
  const watchDevice = vi.spyOn(store, 'watchDevice').mockReturnValue(release)
  const setControl = vi.spyOn(store, 'setControl').mockImplementation(() => undefined)
  const wrapper = mount(CameraHardware, {
    props: {
      device: options.link === undefined ? DEVICE : options.link,
      hidden: options.hidden ?? [],
      'onUpdate:hidden': (hidden: string[]) => wrapper.setProps({ hidden }),
    },
    global: { plugins: [pinia, i18n] },
    attachTo: document.body,
  })
  return { wrapper, store, watchDevice, release, setControl }
}

function sliderNamed(wrapper: ReturnType<typeof setup>['wrapper'], label: string) {
  const slider = wrapper
    .findAll('.app-slider')
    .find((item) => item.find('.app-slider__label').text() === label)
  if (!slider) throw new Error(`no slider ${label}`)
  return slider
}

function checkboxNamed(wrapper: ReturnType<typeof setup>['wrapper'], label: string) {
  const row = wrapper.findAll('.check-row').find((item) => item.text() === label)
  if (!row) throw new Error(`no checkbox ${label}`)
  return row.get('input')
}

describe('CameraHardware', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('groups the controls with each automatic mode above the value it governs', () => {
    const { wrapper } = setup()
    const headings = wrapper
      .findAll('.camera-hardware__group > .text-row-name')
      .map((h) => h.text())
    expect(headings).toEqual(['Exposure', 'Focus', 'White balance', 'Image', 'Anti-flicker'])

    const focus = wrapper.findAll('.camera-hardware__group')[1]!.text()
    expect(focus.indexOf('Autofocus')).toBeLessThan(focus.indexOf('Focus position'))
    expect(wrapper.text()).not.toContain('privacy')
  })

  it('shows an inactive control disabled, with the mode that owns it', () => {
    const { wrapper } = setup()
    const exposure = sliderNamed(wrapper, 'Exposure time')
    expect(exposure.get('.app-slider__track').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Set by the camera in Aperture priority.')
    expect(wrapper.text()).toContain('Set by the camera while autofocus is on.')
  })

  it('shows exposure in milliseconds and writes it back in the camera’s units', async () => {
    const { wrapper, setControl } = setup()
    const exposure = sliderNamed(wrapper, 'Exposure time')
    expect(exposure.get('.app-slider__entry input').element).toHaveProperty('value', '16.6')
    expect(exposure.get('.app-slider__unit').text()).toBe('ms')
    expect(exposure.get('.app-slider__track').attributes('max')).toBe('100')

    const brightness = sliderNamed(wrapper, 'Brightness')
    await brightness.get('.app-slider__track').setValue('12')
    expect(setControl).toHaveBeenLastCalledWith(DEVICE, 'brightness', 12)
  })

  it('writes checkboxes as 0 and 1 and menus as their numeric value', async () => {
    const { wrapper, setControl } = setup()
    await checkboxNamed(wrapper, 'Lower the frame rate in dim light').setValue(true)
    expect(setControl).toHaveBeenLastCalledWith(DEVICE, 'exposure_dynamic_framerate', 1)

    expect(wrapper.text()).toContain('50 Hz')
    expect(wrapper.text()).toContain('Aperture priority')
  })

  it('writes the focus position on screen when autofocus is switched off', async () => {
    const { wrapper, setControl } = setup()
    await checkboxNamed(wrapper, 'Autofocus').setValue(false)
    expect(setControl).toHaveBeenLastCalledWith(DEVICE, 'focus_automatic_continuous', 0, {
      control: 'focus_absolute',
      value: 68,
    })

    await checkboxNamed(wrapper, 'Automatic white balance').setValue(false)
    expect(setControl).toHaveBeenLastCalledWith(DEVICE, 'white_balance_automatic', 0, {
      control: 'white_balance_temperature',
      value: 4600,
    })
  })

  it('keeps a pending value on screen instead of the last read', () => {
    const { wrapper, store } = setup()
    store.writes[`${DEVICE}\u0000contrast`] = {
      value: 70,
      status: 'pending',
      reason: null,
      observed: null,
    } satisfies ControlWrite
    return nextTick().then(() => {
      const contrast = sliderNamed(wrapper, 'Contrast')
      expect(contrast.get('.app-slider__track').element).toHaveProperty('value', '70')
    })
  })

  it('says what the camera refused, kept, or never answered', async () => {
    const { wrapper, store } = setup()
    store.writes[`${DEVICE}\u0000sharpness`] = {
      value: 95,
      status: 'failed',
      reason: 'driver_rejected',
      observed: null,
    }
    store.writes[`${DEVICE}\u0000contrast`] = {
      value: 50,
      status: 'unknown',
      reason: null,
      observed: null,
    }
    store.writes[`${DEVICE}\u0000gain`] = {
      value: 120,
      status: 'clamped',
      reason: null,
      observed: 100,
    }
    await nextTick()
    expect(wrapper.text()).toContain('The camera refused 95.')
    expect(wrapper.text()).toContain('No reply from the camera. Showing what it reports now.')
    expect(wrapper.text()).toContain('Asked for 120; the camera kept 100.')
  })

  it('polls the linked camera while shown and stops when it leaves', () => {
    const { wrapper, watchDevice, release } = setup()
    expect(watchDevice).toHaveBeenCalledWith(DEVICE)
    wrapper.unmount()
    expect(release).toHaveBeenCalled()
  })

  it('shows a linked camera that is unplugged as missing and never substitutes another', () => {
    const { wrapper, watchDevice } = setup({ devices: [] })
    expect(wrapper.text()).toContain('Not connected to the printer.')
    expect(wrapper.find('.camera-hardware__group').exists()).toBe(false)
    expect(watchDevice).not.toHaveBeenCalled()
  })

  it('shows only the device picker until a camera is linked', () => {
    const { wrapper, watchDevice } = setup({ link: null })
    expect(wrapper.text()).toContain('Not linked')
    expect(wrapper.find('.camera-hardware__group').exists()).toBe(false)
    expect(watchDevice).not.toHaveBeenCalled()
  })

  it('moves a hidden control out of its group without writing it', async () => {
    const { wrapper, setControl } = setup()
    await wrapper.get('button[aria-label="Hide Autofocus"]').trigger('click')
    await wrapper.get('button[aria-label="Hide Focus position"]').trigger('click')

    expect(wrapper.emitted('update:hidden')?.at(-1)).toEqual([
      ['focus_automatic_continuous', 'focus_absolute'],
    ])
    const headings = wrapper
      .findAll('.camera-hardware__group > .text-row-name')
      .map((h) => h.text())
    expect(headings).not.toContain('Focus')
    expect(setControl).not.toHaveBeenCalled()
  })

  it('lists hidden controls with their setting and shows one again', async () => {
    const { wrapper, setControl } = setup({
      hidden: ['focus_automatic_continuous', 'focus_absolute', 'pan_absolute'],
    })
    const toggle = wrapper.get('.camera-hardware__hidden > button')
    expect(toggle.text()).toBe('Hidden controls (2)')
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await toggle.trigger('click')
    const rows = wrapper
      .findAll('.camera-hardware__hidden-name')
      .map((name) => name.text().replace(/\s+/g, ' '))
    expect(rows).toEqual(['Autofocus On', 'Focus position 68'])

    await wrapper.get('button[aria-label="Show Autofocus"]').trigger('click')
    expect(wrapper.emitted('update:hidden')?.at(-1)).toEqual([['focus_absolute', 'pan_absolute']])
    expect(checkboxNamed(wrapper, 'Autofocus').element).toHaveProperty('checked', true)
    expect(setControl).not.toHaveBeenCalled()
  })

  it('draws no hidden list while nothing this camera reports is hidden', () => {
    const { wrapper } = setup({ hidden: ['pan_absolute'] })
    expect(wrapper.find('.camera-hardware__hidden').exists()).toBe(false)
  })
})
