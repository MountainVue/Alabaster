import { createPinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import ControlsModule from '@/components/dashboard/modules/ControlsModule.vue'
import { dashboardModuleContextKey } from '@/dashboard/context'
import { i18n } from '@/i18n'
import { usePrinterStore } from '@/stores/printer'
import { usePrinterConfigStore } from '@/stores/printerConfig'
import { useTelemetryStore } from '@/stores/telemetry'

beforeAll(() => {
  // jsdom ships <dialog> without its modal methods, so the shared dialog's
  // open/close watcher has nothing to call.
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

function mountModule(
  options: {
    config?: Record<string, unknown>
    configure?: (stores: {
      printerConfig: ReturnType<typeof usePrinterConfigStore>
      telemetry: ReturnType<typeof useTelemetryStore>
    }) => void
  } = {},
) {
  const pinia = createPinia()
  const printerConfig = usePrinterConfigStore(pinia)
  const telemetry = useTelemetryStore(pinia)
  options.configure?.({ printerConfig, telemetry })

  const config = ref<Record<string, unknown>>(options.config ?? {})
  const wrapper = mount(ControlsModule, {
    global: {
      plugins: [pinia, i18n],
      provide: {
        [dashboardModuleContextKey as symbol]: {
          instanceId: 'controls',
          moduleId: 'controls',
          config: computed(() => config.value),
          updateConfig: (patch: Record<string, unknown>) => {
            config.value = { ...config.value, ...patch }
          },
          isSettingsOpen: computed(() => false),
          openSettings: () => {},
          closeSettings: () => {},
        },
      },
    },
  })
  return { printerConfig, telemetry, wrapper }
}

describe('ControlsModule', () => {
  it('reads the fans Klipper drives on its own as AppOutputRow readings', async () => {
    const { wrapper } = mountModule({
      configure: ({ printerConfig, telemetry }) => {
        printerConfig.settings = {
          'heater_fan hotend_fan': {},
          'controller_fan controller_fan': {},
        }
        telemetry.fans = {
          'heater_fan hotend_fan': { objectName: 'heater_fan hotend_fan', speed: 1, rpm: 4200 },
          'controller_fan controller_fan': {
            objectName: 'controller_fan controller_fan',
            speed: 0,
            rpm: null,
          },
        }
      },
    })
    await flushPromises()

    const rows = wrapper.findAll('.app-output-row').filter((row) => row.find('.fan-icon').exists())
    expect(rows).toHaveLength(2)
    expect(rows[0]?.get('.app-output-row__label').text()).toBe('hotend fan')
    // The unit is a visible sibling of the value, matching AppField/AppSlider.
    expect(rows[0]?.get('.app-output-row__value').text()).toBe('100%')
    expect(rows[1]?.get('.app-output-row__value').text()).toBe('0%')

    // The running fan's icon spins; the idle one's does not.
    const icons = rows.map((row) => row.get('.fan-icon'))
    expect(icons[0]?.classes()).toContain('fan-icon--spinning')
    expect(icons[1]?.classes()).not.toContain('fan-icon--spinning')
  })

  it('drives the part-cooling fan from an AppSlider that commits on release or a stepper press', async () => {
    const { printerConfig, wrapper } = mountModule({
      configure: ({ printerConfig, telemetry }) => {
        printerConfig.settings = { fan: {} }
        telemetry.fans = { fan: { objectName: 'fan', speed: 0.4, rpm: null } }
      },
    })
    await flushPromises()

    const setFanSpeed = vi.spyOn(usePrinterStore(), 'setFanSpeed').mockResolvedValue(true)
    const slider = wrapper.get('.app-slider')
    expect(slider.text()).toContain('Part fan')

    const track = slider.get('.app-slider__track')
    ;(track.element as HTMLInputElement).value = '75'
    await track.trigger('input')
    expect(setFanSpeed).not.toHaveBeenCalled()
    await track.trigger('change')
    expect(setFanSpeed).toHaveBeenLastCalledWith(75)

    await slider.get('.app-slider__stepper--up').trigger('click')
    expect(setFanSpeed).toHaveBeenLastCalledWith(76)

    expect(printerConfig.fans[0]?.kind).toBe('part')
  })

  it('shows the unavailable dash rather than a stale speed before Klipper reports one', async () => {
    const { wrapper } = mountModule({
      configure: ({ printerConfig }) => {
        printerConfig.settings = { 'heater_fan hotend_fan': {} }
      },
    })
    await flushPromises()

    // No unit rides along beside a placeholder that is not itself a value.
    expect(wrapper.get('.app-output-row__value').text()).toBe('—')
  })

  it('renders a digital pin and a PWM pin in the same list, each keeping its own control', async () => {
    const { wrapper } = mountModule({
      configure: ({ printerConfig }) => {
        printerConfig.settings = {
          'output_pin led': { pwm: false },
          'output_pin laser': { pwm: true, scale: 255 },
        }
      },
    })
    await flushPromises()

    const rows = wrapper.findAll('.pin-row, .output-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.find('input.switch').exists()).toBe(true)
    expect(rows[0]?.find('input[type="range"]').exists()).toBe(false)
    expect(rows[1]?.find('input[type="range"]').exists()).toBe(true)
  })

  it('shares one separator across fan sliders, pins, and monitored fans, flush only on the true last row', async () => {
    const { wrapper } = mountModule({
      configure: ({ printerConfig, telemetry }) => {
        printerConfig.settings = {
          fan: {},
          'output_pin led': { pwm: false },
          'heater_fan hotend_fan': {},
        }
        telemetry.fans = {
          fan: { objectName: 'fan', speed: 0.5, rpm: null },
          'heater_fan hotend_fan': { objectName: 'heater_fan hotend_fan', speed: 1, rpm: 4200 },
        }
      },
    })
    await flushPromises()

    // Sliders and AppOutputRow take `output-row`, since `.pin-row`'s own
    // layout rules would collapse AppSlider's two-row anatomy into one.
    const rows = wrapper.findAll('.output-row')
    expect(rows).toHaveLength(3)
    expect(rows.map((row) => row.classes('output-row--flush'))).toEqual([false, false, true])
  })

  it('toggles a digital pin through the switch rather than a button', async () => {
    const { wrapper } = mountModule({
      configure: ({ printerConfig }) => {
        printerConfig.settings = { 'output_pin led': { pwm: false } }
      },
    })
    await flushPromises()

    const setOutputPin = vi.spyOn(usePrinterStore(), 'setOutputPin').mockResolvedValue(true)
    const toggle = wrapper.get('.output-row input.switch')
    expect((toggle.element as HTMLInputElement).checked).toBe(false)

    await toggle.setValue(true)

    expect(setOutputPin).toHaveBeenCalledWith('output_pin led', 1)
  })

  it('switches an LED off and back on to the colour it was lit in', async () => {
    const { wrapper, telemetry } = mountModule({
      configure: ({ printerConfig, telemetry }) => {
        printerConfig.settings = { 'neopixel sequins': { color_order: ['GRB'] } }
        telemetry.leds = { 'neopixel sequins': { red: 0.4, green: 0, blue: 1, white: 0 } }
      },
    })
    await flushPromises()

    const setLed = vi.spyOn(usePrinterStore(), 'setLed').mockResolvedValue(true)
    const toggle = wrapper.get('.output-row input.switch')
    expect((toggle.element as HTMLInputElement).checked).toBe(true)
    expect(wrapper.get('.led-swatch').attributes('style')).toContain('rgb(102 0 255)')

    await toggle.setValue(false)
    expect(setLed).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'sequins' }), {
      red: 0,
      green: 0,
      blue: 0,
      white: 0,
    })

    telemetry.leds = { 'neopixel sequins': { red: 0, green: 0, blue: 0, white: 0 } }
    await flushPromises()
    await toggle.setValue(true)
    expect(setLed).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'sequins' }), {
      red: 0.4,
      green: 0,
      blue: 1,
      white: 0,
    })
  })

  it('turns a never-lit RGBW LED on to its white channel', async () => {
    const { wrapper } = mountModule({
      configure: ({ printerConfig, telemetry }) => {
        printerConfig.settings = { 'neopixel sequins': { color_order: ['GRBW'] } }
        telemetry.leds = { 'neopixel sequins': { red: 0, green: 0, blue: 0, white: 0 } }
      },
    })
    await flushPromises()

    const setLed = vi.spyOn(usePrinterStore(), 'setLed').mockResolvedValue(true)
    await wrapper.get('.output-row input.switch').setValue(true)

    expect(setLed).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'sequins' }), {
      red: 0,
      green: 0,
      blue: 0,
      white: 1,
    })
  })

  it('sends a burst of colour changes as the newest one behind the command in flight', async () => {
    const { wrapper } = mountModule({
      configure: ({ printerConfig, telemetry }) => {
        printerConfig.settings = { 'neopixel sequins': { color_order: ['GRB'] } }
        telemetry.leds = { 'neopixel sequins': { red: 1, green: 1, blue: 1, white: 0 } }
      },
    })
    await flushPromises()

    let finish: (sent: boolean) => void = () => undefined
    const setLed = vi
      .spyOn(usePrinterStore(), 'setLed')
      .mockImplementation(() => new Promise<boolean>((resolve) => (finish = resolve)))
    await wrapper.get('.led-swatch').trigger('click')
    const dialog = wrapper.getComponent({ name: 'LedColorDialog' })
    const color = (red: number) => ({ red, green: 0, blue: 0, white: 0 })

    dialog.vm.$emit('change', color(0.1))
    dialog.vm.$emit('change', color(0.2))
    dialog.vm.$emit('change', color(0.3))
    expect(setLed).toHaveBeenCalledTimes(1)

    finish(true)
    await flushPromises()
    expect(setLed).toHaveBeenCalledTimes(2)
    expect(setLed).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: 'sequins' }),
      color(0.3),
    )
  })

  it('hides LEDs when the card turns them off', async () => {
    const { wrapper } = mountModule({
      config: { showLeds: false },
      configure: ({ printerConfig }) => {
        printerConfig.settings = { 'neopixel sequins': { color_order: ['GRB'] } }
      },
    })
    await flushPromises()

    expect(wrapper.find('.led-swatch').exists()).toBe(false)
  })
})
