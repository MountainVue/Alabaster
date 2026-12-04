import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  MoonrakerRequestTimeoutError,
  MoonrakerRpcError,
  type NotificationHandler,
} from '@/services/moonraker'
import type { OutpostControl, OutpostControlsPayload } from '@/services/outpost/protocol'
import { useAvailabilityStore } from '@/stores/availability'
import {
  CONTROLS_POLL_MS,
  useCameraControlsStore,
  WRITE_INTERVAL_MS,
} from '@/stores/cameraControls'
import { useMoonrakerStore } from '@/stores/moonraker'
import { useOutpostStore } from '@/stores/outpost'

const DEVICE = 'by-id:usb-WNDZ-8M_Lightburn_Camera_200901010001-video-index0'

type Handler = (args: Record<string, unknown>) => unknown

function control(name: string, value: number, extra: Partial<OutpostControl> = {}): OutpostControl {
  return {
    id: 1,
    name,
    type: 'int',
    section: 'User Controls',
    minimum: -64,
    maximum: 64,
    step: 1,
    default: 0,
    value,
    menu: null,
    flags: ['has-min-max'],
    editable: true,
    blocked: null,
    problems: [],
    ...extra,
  }
}

function payload(revision: number, brightness: number): OutpostControlsPayload {
  return {
    device: DEVICE,
    revision,
    observed_at: 0,
    controls: [control('brightness', brightness)],
    diagnostics: [],
  }
}

function refusal(reason: string): MoonrakerRpcError {
  return new MoonrakerRpcError({
    code: 424,
    message: 'Agent outpost RPC error',
    data: { code: -32000, message: 'refused', data: { reason } },
  })
}

function harness(handlers: Record<string, Handler>, agents = ['outpost'], protocol = 1) {
  const moonraker = useMoonrakerStore()
  const notifications = new Map<string, NotificationHandler>()
  vi.spyOn(moonraker, 'onPrinterChange').mockReturnValue(() => undefined)
  vi.spyOn(moonraker, 'onNotification').mockImplementation((method, handler) => {
    notifications.set(method, handler)
    return () => undefined
  })
  const outpostCalls: Array<[string, Record<string, unknown>]> = []
  vi.spyOn(moonraker, 'rpcCall').mockImplementation((async (method: string, params: unknown) => {
    if (method === 'server.extensions.list') {
      return { agents: agents.map((name) => ({ name, version: '1', type: 'agent', url: '' })) }
    }
    if (method === 'server.extensions.request') {
      const request = params as { method: string; arguments: Record<string, unknown> }
      outpostCalls.push([request.method, request.arguments])
      if (request.method === 'outpost.info') {
        return {
          name: 'outpost',
          version: '0.1.0',
          protocol,
          instance: 'a',
          started_at: 0,
          features: [],
          methods: [],
        }
      }
      const handler = handlers[request.method]
      if (!handler) throw new Error(`unexpected ${request.method}`)
      return handler(request.arguments)
    }
    throw new Error(`unexpected ${method}`)
  }) as never)

  function agentEvent(event: string, data?: unknown): void {
    notifications.get('notify_agent_event')?.({
      jsonrpc: '2.0',
      method: 'notify_agent_event',
      params: [{ agent: 'outpost', event, data }],
    })
  }

  const writes = () => outpostCalls.filter(([method]) => method === 'camera.set_control')
  return { outpostCalls, writes, agentEvent }
}

async function boot() {
  useAvailabilityStore().moonrakerConnected({ klippy_connected: true, klippy_state: 'ready' })
  const outpost = useOutpostStore()
  const controls = useCameraControlsStore()
  outpost.start()
  controls.start()
  await vi.advanceTimersByTimeAsync(0)
  return { outpost, controls }
}

describe('outpost store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.restoreAllMocks()
    setActivePinia(createPinia())
  })
  afterEach(() => vi.useRealTimers())

  it('is present only when the agent is listed and speaks protocol 1', async () => {
    harness({})
    const { outpost } = await boot()
    expect(outpost.present).toBe(true)
  })

  it('is absent on a host without Outpost', async () => {
    harness({}, ['OctoEverywhere'])
    const { outpost } = await boot()
    expect(outpost.detected).toBe(true)
    expect(outpost.present).toBe(false)
  })

  it('reports a newer protocol as unsupported rather than present', async () => {
    harness({}, ['outpost'], 2)
    const { outpost } = await boot()
    expect(outpost.present).toBe(false)
    expect(outpost.unsupported).toBe(true)
  })

  it('follows the agent disconnecting and coming back', async () => {
    const { agentEvent } = harness({})
    const { outpost } = await boot()
    agentEvent('disconnected')
    expect(outpost.present).toBe(false)
    agentEvent('connected')
    await vi.advanceTimersByTimeAsync(0)
    expect(outpost.present).toBe(true)
  })
})

describe('camera controls store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.restoreAllMocks()
    setActivePinia(createPinia())
  })
  afterEach(() => vi.useRealTimers())

  it('sends a dragged slider at most once per interval and always sends the last value', async () => {
    let brightness = 0
    let revision = 1
    const { writes } = harness({
      'camera.list_devices': () => ({ devices: [], observed_at: 0 }),
      'camera.set_control': (args) => {
        brightness = args.value as number
        return {
          ...payload(++revision, brightness),
          control: 'brightness',
          requested: brightness,
          observed: brightness,
          clamped: false,
        }
      },
    })
    const { controls } = await boot()

    controls.setControl(DEVICE, 'brightness', 1)
    await vi.advanceTimersByTimeAsync(0)
    for (const value of [2, 3, 4, 5]) {
      controls.setControl(DEVICE, 'brightness', value)
      await vi.advanceTimersByTimeAsync(10)
    }
    expect(writes().map(([, args]) => args.value)).toEqual([1])

    await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS)
    expect(writes().map(([, args]) => args.value)).toEqual([1, 5])
    expect(controls.control(DEVICE, 'brightness')?.value).toBe(5)
    expect(controls.writeFor(DEVICE, 'brightness')).toBeNull()
  })

  it('keeps Outpost’s refusal reason and never retries the write', async () => {
    const { writes } = harness({
      'camera.list_devices': () => ({ devices: [], observed_at: 0 }),
      'camera.get_controls': () => payload(1, 0),
      'camera.set_control': () => {
        throw refusal('inactive')
      },
    })
    const { controls } = await boot()

    controls.setControl(DEVICE, 'brightness', 10)
    await vi.advanceTimersByTimeAsync(0)

    expect(controls.writeFor(DEVICE, 'brightness')).toEqual({
      value: 10,
      status: 'failed',
      reason: 'inactive',
      observed: null,
    })
    expect(controls.control(DEVICE, 'brightness')?.value).toBe(0)
    await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 4)
    expect(writes()).toHaveLength(1)

    controls.setControl(DEVICE, 'brightness', 11)
    await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS)
    expect(writes()).toHaveLength(2)
  })

  it('marks a write whose reply never came as unknown and reads the camera again', async () => {
    const { outpostCalls } = harness({
      'camera.list_devices': () => ({ devices: [], observed_at: 0 }),
      'camera.get_controls': () => payload(7, 3),
      'camera.set_control': () => {
        throw new MoonrakerRequestTimeoutError('server.extensions.request', 20_000)
      },
    })
    const { controls } = await boot()

    controls.setControl(DEVICE, 'brightness', 10)
    await vi.advanceTimersByTimeAsync(0)

    expect(controls.writeFor(DEVICE, 'brightness')?.status).toBe('unknown')
    expect(outpostCalls.at(-1)?.[0]).toBe('camera.get_controls')
    expect(controls.control(DEVICE, 'brightness')?.value).toBe(3)
  })

  it('writes the manual value only once the mode change is confirmed', async () => {
    let release: (() => void) | null = null
    let revision = 1
    const { writes } = harness({
      'camera.list_devices': () => ({ devices: [], observed_at: 0 }),
      'camera.set_control': async (args) => {
        if (args.control === 'focus_automatic_continuous') {
          await new Promise<void>((resolve) => (release = resolve))
        }
        return {
          ...payload(++revision, 0),
          control: args.control,
          requested: args.value,
          observed: args.value,
          clamped: false,
        }
      },
    })
    const { controls } = await boot()

    controls.setControl(DEVICE, 'focus_automatic_continuous', 0, {
      control: 'focus_absolute',
      value: 68,
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(writes().map(([, args]) => args.control)).toEqual(['focus_automatic_continuous'])

    release!()
    await vi.advanceTimersByTimeAsync(0)
    expect(writes().map(([, args]) => [args.control, args.value])).toEqual([
      ['focus_automatic_continuous', 0],
      ['focus_absolute', 68],
    ])
  })

  it('drops the manual value when the mode change is refused', async () => {
    const { writes } = harness({
      'camera.list_devices': () => ({ devices: [], observed_at: 0 }),
      'camera.get_controls': () => payload(1, 0),
      'camera.set_control': () => {
        throw refusal('driver_rejected')
      },
    })
    const { controls } = await boot()

    controls.setControl(DEVICE, 'focus_automatic_continuous', 0, {
      control: 'focus_absolute',
      value: 68,
    })
    await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 2)
    expect(writes().map(([, args]) => args.control)).toEqual(['focus_automatic_continuous'])
  })

  it('reports the value the camera kept when it clamps a write', async () => {
    harness({
      'camera.list_devices': () => ({ devices: [], observed_at: 0 }),
      'camera.set_control': () => ({
        ...payload(2, 100),
        control: 'brightness',
        requested: 120,
        observed: 100,
        clamped: true,
      }),
    })
    const { controls } = await boot()

    controls.setControl(DEVICE, 'brightness', 120)
    await vi.advanceTimersByTimeAsync(0)

    expect(controls.writeFor(DEVICE, 'brightness')).toEqual({
      value: 120,
      status: 'clamped',
      reason: null,
      observed: 100,
    })
  })

  it('ignores a reply older than what is already shown', async () => {
    const { agentEvent } = harness({
      'camera.list_devices': () => ({ devices: [], observed_at: 0 }),
    })
    const { controls } = await boot()

    agentEvent('camera.controls_changed', payload(5, 20))
    agentEvent('camera.controls_changed', payload(4, 10))
    expect(controls.control(DEVICE, 'brightness')?.value).toBe(20)
  })

  it('polls while watched and stops when the last watcher leaves', async () => {
    const { outpostCalls } = harness({
      'camera.list_devices': () => ({ devices: [], observed_at: 0 }),
      'camera.get_controls': () => payload(1, 0),
    })
    const { controls } = await boot()
    const reads = () => outpostCalls.filter(([method]) => method === 'camera.get_controls').length

    const releaseA = controls.watchDevice(DEVICE)
    const releaseB = controls.watchDevice(DEVICE)
    await vi.advanceTimersByTimeAsync(CONTROLS_POLL_MS * 2)
    expect(reads()).toBe(3)

    releaseA()
    await vi.advanceTimersByTimeAsync(CONTROLS_POLL_MS)
    expect(reads()).toBe(4)

    releaseB()
    await vi.advanceTimersByTimeAsync(CONTROLS_POLL_MS * 3)
    expect(reads()).toBe(4)
  })

  it('takes the device list from Outpost’s hotplug event', async () => {
    const { agentEvent } = harness({
      'camera.list_devices': () => ({ devices: [], observed_at: 0 }),
    })
    const { controls } = await boot()
    agentEvent('camera.devices_changed', { devices: [{ id: DEVICE }], observed_at: 1 })
    expect(controls.deviceById(DEVICE)).not.toBeNull()
  })
})
