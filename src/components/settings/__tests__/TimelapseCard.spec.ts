import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import TimelapseCard from '@/components/settings/TimelapseCard.vue'
import { i18n } from '@/i18n'
import type { MoonrakerWebcam } from '@/services/moonraker/types'
import { useAvailabilityStore } from '@/stores/availability'
import { useMoonrakerStore } from '@/stores/moonraker'
import { usePrinterStore } from '@/stores/printer'
import { useWebcamsStore } from '@/stores/webcams'

enableAutoUnmount(afterEach)

let pinia: Pinia

function webcam(name: string, extra: Partial<MoonrakerWebcam> = {}): MoonrakerWebcam {
  return {
    uid: `uid-${name}`,
    name,
    service: 'mjpegstreamer',
    enabled: true,
    stream_url: '/webcam/?action=stream',
    snapshot_url: '/webcam/?action=snapshot',
    ...extra,
  }
}

async function mountCard(settings: Record<string, unknown> = {}) {
  const rpcCall = vi.spyOn(useMoonrakerStore(pinia), 'rpcCall').mockImplementation(((
    method: string,
  ) => {
    if (method.startsWith('machine.timelapse.')) {
      return Promise.resolve({ enabled: true, ...settings })
    }
    return Promise.resolve({})
  }) as never)
  const card = mount(TimelapseCard, { global: { plugins: [i18n, pinia] } })
  await flushPromises()
  return { card, rpcCall }
}

function rowNames(card: VueWrapper): string[] {
  return card.findAll('.settings-row__label').map((label) => label.text())
}

function field(card: VueWrapper, name: string) {
  return card.get<HTMLInputElement>(`input[aria-label="${name}"]`)
}

function checkbox(card: VueWrapper, label: string) {
  const row = card.findAll('label.check-row').find((candidate) => candidate.text() === label)
  if (!row) throw new Error(`No check row labelled ${label}`)
  return row.get('input')
}

function button(card: VueWrapper, label: string) {
  const found = card.findAll('.segmented button').find((candidate) => candidate.text() === label)
  if (!found) throw new Error(`No button labelled ${label}`)
  return found
}

beforeEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  pinia = createPinia()
  setActivePinia(pinia)
  useMoonrakerStore(pinia).connectionPhase = 'connected'
  useAvailabilityStore(pinia).moonrakerConnected({ klippy_connected: true, klippy_state: 'ready' })
})

describe('Settings › Timelapse', () => {
  it('posts the camera by name, offering only enabled cameras that take stills', async () => {
    useWebcamsStore(pinia).webcams = [
      webcam('Bed'),
      webcam('Nozzle', { snapshot_url: '' }),
      webcam('Spare', { enabled: false }),
    ]
    const { card, rpcCall } = await mountCard({ camera: 'Old camera' })
    const select = card.get<HTMLSelectElement>('select[aria-label="Camera"]')

    expect(select.findAll('option').map((option) => option.text())).toEqual([
      'First camera',
      'Bed',
      'Old camera',
    ])
    expect(select.element.value).toBe('Old camera')

    await select.setValue('Bed')
    expect(rpcCall).toHaveBeenCalledWith('machine.timelapse.post_settings', { camera: 'Bed' })
  })

  it('asks for an interval only when recording on a timer', async () => {
    const { card, rpcCall } = await mountCard({ mode: 'layermacro' })
    expect(rowNames(card)).not.toContain('Interval')
    expect(button(card, 'Every layer').attributes('aria-pressed')).toBe('true')

    await button(card, 'On a timer').trigger('click')
    expect(rpcCall).toHaveBeenCalledWith('machine.timelapse.post_settings', { mode: 'hyperlapse' })

    const timer = await mountCard({ mode: 'hyperlapse' })
    expect(rowNames(timer.card)).toContain('Interval')
  })

  it('hides the parking settings while parking is off', async () => {
    const { card } = await mountCard({ parkhead: false })

    expect(card.find('select[aria-label="Position"]').exists()).toBe(false)
    expect(rowNames(card)).not.toContain('Hold')
    expect(card.find('input[aria-label="Retract"]').exists()).toBe(false)
    expect(card.text()).not.toContain('Use firmware retraction')
  })

  it('shows only the coordinates the park position moves along', async () => {
    const alongX = await mountCard({ parkhead: true, parkpos: 'x_only' })
    expect(rowNames(alongX.card)).toEqual(expect.arrayContaining(['X', 'Z lift', 'Hold']))
    expect(rowNames(alongX.card)).not.toContain('Y')
    expect(field(alongX.card, 'X').attributes('disabled')).toBeUndefined()

    const corner = await mountCard({ parkhead: true, parkpos: 'back_left' })
    expect(rowNames(corner.card)).not.toContain('X')
    expect(rowNames(corner.card)).not.toContain('Z lift')
  })

  it('offers firmware retraction only where Klipper has it, and then disables the retract fields', async () => {
    const without = await mountCard({ parkhead: true, fw_retract: true })
    expect(checkbox(without.card, 'Use firmware retraction').attributes('disabled')).toBeDefined()
    expect(without.card.text()).toContain('Needs [firmware_retraction] in printer.cfg.')
    expect(field(without.card, 'Retract').attributes('disabled')).toBeUndefined()

    usePrinterStore(pinia).retraction.hasSettings = true
    const withFirmware = await mountCard({ parkhead: true, fw_retract: true })
    expect(
      checkbox(withFirmware.card, 'Use firmware retraction').attributes('disabled'),
    ).toBeUndefined()
    expect(field(withFirmware.card, 'Retract').attributes('disabled')).toBeDefined()
  })

  it('switches between a fixed frame rate and fitting a length', async () => {
    const fixed = await mountCard({ variable_fps: false })
    expect(rowNames(fixed.card)).toContain('Frames per second')
    expect(rowNames(fixed.card)).not.toContain('Length')

    const { card, rpcCall } = await mountCard({ variable_fps: true })
    expect(rowNames(card)).toEqual(expect.arrayContaining(['Length', 'Min fps', 'Max fps']))
    expect(rowNames(card)).not.toContain('Frames per second')

    await button(card, 'Fixed').trigger('click')
    expect(rpcCall).toHaveBeenCalledWith('machine.timelapse.post_settings', { variable_fps: false })
  })

  it('rounds a whole-number setting before posting it', async () => {
    const { card, rpcCall } = await mountCard({ variable_fps: false })
    const frameRate = field(card, 'Frames per second')

    await frameRate.setValue('24.4')
    await frameRate.trigger('keydown', { key: 'Enter' })

    expect(rpcCall).toHaveBeenCalledWith('machine.timelapse.post_settings', {
      output_framerate: 24,
    })
  })

  it('posts the encoding settings as text, trimmed', async () => {
    const { card, rpcCall } = await mountCard()
    expect(field(card, 'Time in the file name').element.value).toBe('%Y%m%d_%H%M')

    const pixelFormat = field(card, 'Pixel format')
    await pixelFormat.setValue(' yuv444p ')
    await pixelFormat.trigger('keydown', { key: 'Enter' })

    expect(rpcCall).toHaveBeenCalledWith('machine.timelapse.post_settings', {
      pixelformat: 'yuv444p',
    })
  })

  it('disables a setting moonraker.conf holds and says where it is set', async () => {
    const { card } = await mountCard({
      variable_fps: false,
      blockedsettings: ['output_framerate', 'autorender'],
    })

    expect(field(card, 'Frames per second').attributes('disabled')).toBeDefined()
    expect(checkbox(card, 'Render when a print ends').attributes('disabled')).toBeDefined()
    expect(field(card, 'Quality').attributes('disabled')).toBeUndefined()
    expect(card.findAll('.timelapse-settings__locked')).toHaveLength(2)
  })

  it('offers a retry when the printer sends no settings', async () => {
    vi.spyOn(useMoonrakerStore(pinia), 'rpcCall').mockRejectedValue(new Error('Method not found'))
    const card = mount(TimelapseCard, { global: { plugins: [i18n, pinia] } })
    await flushPromises()

    expect(card.text()).toContain('The printer did not send its timelapse settings.')
    expect(card.find('.check-row').exists()).toBe(false)
  })
})
