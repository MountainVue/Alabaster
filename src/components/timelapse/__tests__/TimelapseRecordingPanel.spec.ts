import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import TimelapseRecordingPanel from '@/components/timelapse/TimelapseRecordingPanel.vue'
import { i18n } from '@/i18n'
import type { NotificationHandler } from '@/services/moonraker'
import { useAvailabilityStore } from '@/stores/availability'
import { useMacrosStore } from '@/stores/macros'
import { useMoonrakerStore } from '@/stores/moonraker'
import { usePrinterStore } from '@/stores/printer'

enableAutoUnmount(afterEach)

let pinia: Pinia
let eventHandler: NotificationHandler | undefined

function event(payload: Record<string, unknown>): void {
  eventHandler?.({ jsonrpc: '2.0', method: 'notify_timelapse_event', params: [payload] })
}

async function mountPanel(
  options: { settings?: Record<string, unknown>; frames?: number; macros?: string[] } = {},
) {
  const moonraker = useMoonrakerStore(pinia)
  const rpcCall = vi.spyOn(moonraker, 'rpcCall').mockImplementation(((method: string) => {
    if (
      method === 'machine.timelapse.get_settings' ||
      method === 'machine.timelapse.post_settings'
    ) {
      return Promise.resolve({ enabled: true, autorender: true, ...options.settings })
    }
    if (method === 'machine.timelapse.lastframeinfo') {
      const frames = options.frames ?? 0
      return Promise.resolve({
        framecount: frames,
        lastframefile: frames > 0 ? `frame${String(frames).padStart(6, '0')}.jpg` : '',
      })
    }
    if (method === 'machine.timelapse.render') return new Promise(() => undefined)
    return Promise.resolve({})
  }) as never)
  vi.spyOn(moonraker, 'onNotification').mockImplementation((method, handler) => {
    if (method === 'notify_timelapse_event') eventHandler = handler
    return () => undefined
  })
  const macros = useMacrosStore(pinia)
  macros.hasDiscovered = true
  macros.allMacroNames = new Set(options.macros ?? ['TIMELAPSE_TAKE_FRAME', 'TIMELAPSE_RENDER'])

  const panel = mount(TimelapseRecordingPanel, {
    global: { plugins: [i18n, pinia], stubs: { RouterLink: RouterLinkStub } },
  })
  await flushPromises()
  return { panel, rpcCall }
}

function renderButton(panel: Awaited<ReturnType<typeof mountPanel>>['panel']) {
  return panel.findAll('button').find((button) => button.text() === 'Render')!
}

beforeEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  eventHandler = undefined
  pinia = createPinia()
  setActivePinia(pinia)
  useMoonrakerStore(pinia).connectionPhase = 'connected'
  useAvailabilityStore(pinia).moonrakerConnected({ klippy_connected: true, klippy_state: 'ready' })
})

describe('Timelapse recording panel', () => {
  it('says what is being recorded during a print, and refuses to render until it ends', async () => {
    const printer = usePrinterStore(pinia)
    printer.printStats.state = 'printing'
    printer.printStats.filename = 'Cable clip.gcode'
    const { panel } = await mountPanel({ frames: 214 })

    expect(panel.get('.machine-panel-summary').text()).toBe(
      'Recording every layer of Cable clip. Renders when the print ends.',
    )
    expect(panel.get('.machine-stat__value strong').text()).toBe('214')
    expect(panel.get('img.timelapse-recording__frame').attributes('src')).toContain(
      '/server/files/timelapse_frames/frame000214.jpg',
    )
    expect(renderButton(panel).attributes('disabled')).toBeDefined()

    printer.printStats.state = 'paused'
    await flushPromises()
    expect(renderButton(panel).attributes('disabled')).toBeDefined()
  })

  it('says how to render by hand when autorender is off', async () => {
    usePrinterStore(pinia).printStats.state = 'printing'
    const { panel } = await mountPanel({ settings: { autorender: false }, frames: 3 })

    expect(panel.get('.machine-panel-summary').text()).toContain('Render once the print ends.')
  })

  it('renders the frames left after a print, and follows the progress', async () => {
    const printer = usePrinterStore(pinia)
    printer.printStats.state = 'cancelled'
    printer.printStats.filename = 'Cable clip.gcode'
    const { panel, rpcCall } = await mountPanel({ frames: 214 })
    expect(panel.get('.machine-panel-summary').text()).toBe('214 frames from Cable clip.')

    await renderButton(panel).trigger('click')
    expect(rpcCall).toHaveBeenCalledWith('machine.timelapse.render', undefined, { timeoutMs: null })

    event({ action: 'render', status: 'started', framecount: '214', settings: {} })
    event({ action: 'render', status: 'running', progress: 42 })
    await flushPromises()
    expect(panel.get('.machine-panel-summary').text()).toBe('Rendering 214 frames at 30 fps.')
    expect(panel.get('.app-progress-bar').attributes('aria-valuenow')).toBe('42')
    expect(renderButton(panel).attributes('data-pending')).toBe('true')

    event({ action: 'render', status: 'success' })
    await flushPromises()
    expect(panel.find('.app-progress-bar').exists()).toBe(false)
  })

  it('warns when every-layer mode has taken no frame six layers in', async () => {
    const printer = usePrinterStore(pinia)
    printer.printStats.state = 'printing'
    printer.printStats.currentLayer = 5
    const { panel } = await mountPanel({ frames: 0 })
    expect(panel.find('.timelapse-recording__warning').exists()).toBe(false)

    printer.printStats.currentLayer = 6
    await flushPromises()
    expect(panel.get('.timelapse-recording__warning').text()).toContain('TIMELAPSE_TAKE_FRAME')
  })

  it('never warns about missing frames on a timer, which needs no slicer setup', async () => {
    const printer = usePrinterStore(pinia)
    printer.printStats.state = 'printing'
    printer.printStats.currentLayer = 20
    const { panel } = await mountPanel({ settings: { mode: 'hyperlapse' }, frames: 0 })

    expect(panel.find('.timelapse-recording__warning').exists()).toBe(false)
  })

  it('names the missing include when Klipper has no timelapse macros', async () => {
    const { panel } = await mountPanel({ macros: ['PAUSE', 'RESUME'] })

    expect(panel.get('.timelapse-recording__warning').text()).toContain('[include timelapse.cfg]')
    expect(panel.find('.timelapse-recording__body').exists()).toBe(false)
  })

  it('turns recording off from the panel', async () => {
    const { panel, rpcCall } = await mountPanel()

    await panel.findAll('input[type="checkbox"]')[0]!.setValue(false)

    expect(rpcCall).toHaveBeenCalledWith('machine.timelapse.post_settings', { enabled: false })
  })
})
