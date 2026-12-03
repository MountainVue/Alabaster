import { flushPromises, mount } from '@vue/test-utils'
import { beforeAll, describe, expect, it } from 'vitest'

import LedColorDialog from '@/components/LedColorDialog.vue'
import { i18n } from '@/i18n'
import type { LedChannel } from '@/stores/printerConfig'
import type { LedColor } from '@/stores/telemetry'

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
  // jsdom has no pointer capture.
  const elementPrototype = window.HTMLElement.prototype as unknown as Record<string, unknown>
  elementPrototype.setPointerCapture ??= () => undefined
})

async function mountDialog(channels: LedChannel[]) {
  const wrapper = mount(LedColorDialog, {
    props: {
      open: true,
      title: 'sequins',
      channels,
      initialValue: { red: 1, green: 0, blue: 0, white: 0.5 },
    },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

function pointer(type: string, clientX: number, clientY: number): Event {
  const event = new MouseEvent(type, { clientX, clientY, buttons: 1, bubbles: true })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  return event
}

function lastChanges(wrapper: Awaited<ReturnType<typeof mountDialog>>): LedColor[] {
  return ((wrapper.emitted('change') ?? []) as Array<[LedColor]>).map(([color]) => color)
}

describe('LedColorDialog', () => {
  it('sends a drag once, when it is released, with no Apply to press', async () => {
    const wrapper = await mountDialog(['R', 'G', 'B', 'W'])
    expect(wrapper.text()).not.toContain('Apply')

    const wheel = wrapper.get('.led-color-dialog__wheel')
    wheel.element.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 200, height: 200 }) as DOMRect
    wheel.element.dispatchEvent(pointer('pointerdown', 200, 100))
    // Straight down from the centre, at the rim: hue 180°, fully saturated.
    wheel.element.dispatchEvent(pointer('pointermove', 100, 200))
    expect(wrapper.emitted('change')).toBeUndefined()

    wheel.element.dispatchEvent(pointer('pointerup', 100, 200))
    expect(lastChanges(wrapper)).toEqual([{ red: 0, green: 1, blue: 1, white: 0.5 }])
  })

  it('takes exact red, green and blue values', async () => {
    const wrapper = await mountDialog(['R', 'G', 'B'])
    const fields = wrapper.findAll('.led-color-dialog__fields input')
    expect(fields).toHaveLength(3)

    await fields[1]!.setValue('128')
    await fields[1]!.trigger('keydown', { key: 'Enter' })
    await fields[1]!.trigger('blur')

    expect(lastChanges(wrapper).at(-1)).toEqual({ red: 1, green: 128 / 255, blue: 0, white: 0 })
  })

  it('sets white from its track on release', async () => {
    const wrapper = await mountDialog(['R', 'G', 'B', 'W'])
    const track = wrapper.get('.led-color-dialog__track--white')
    track.element.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 200, height: 10 }) as DOMRect
    track.element.dispatchEvent(pointer('pointerdown', 50, 5))
    track.element.dispatchEvent(pointer('pointerup', 50, 5))

    expect(lastChanges(wrapper).map((color) => color.white)).toEqual([0.25])
  })

  it('sets white from its field', async () => {
    const wrapper = await mountDialog(['R', 'G', 'B', 'W'])
    const fields = wrapper.findAll('.led-color-dialog__fields input')
    expect(fields).toHaveLength(4)
    await fields[3]!.setValue('255')
    await fields[3]!.trigger('keydown', { key: 'Enter' })
    await fields[3]!.trigger('blur')

    expect(lastChanges(wrapper).at(-1)?.white).toBe(1)
  })

  it('draws only the white track and field for a white-only LED', async () => {
    const wrapper = await mountDialog(['W'])
    expect(wrapper.find('.led-color-dialog__wheel').exists()).toBe(false)
    expect(wrapper.findAll('.led-color-dialog__track')).toHaveLength(1)
    expect(wrapper.findAll('.led-color-dialog__fields input')).toHaveLength(1)
  })

  it('closes from [x], Escape, and a click on the backdrop, but not inside', async () => {
    const wrapper = await mountDialog(['R', 'G', 'B'])
    await wrapper.get('.led-color-dialog__body').trigger('click')
    expect(wrapper.emitted('close')).toBeUndefined()

    await wrapper.get('header button').trigger('click')
    await wrapper.get('dialog').trigger('cancel')
    await wrapper.get('dialog').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(3)
  })
})
