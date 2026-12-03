import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NotificationHandler } from '@/services/moonraker'
import { useAvailabilityStore } from '@/stores/availability'
import { useMoonrakerStore } from '@/stores/moonraker'
import { usePrinterStore } from '@/stores/printer'
import {
  estimateVideo,
  readTimelapseSettings,
  useTimelapseRecordingStore,
} from '@/stores/timelapseRecording'
import { useToastsStore } from '@/stores/toasts'

const rawSettings = {
  enabled: true,
  mode: 'layermacro',
  camera: 'Nozzle',
  parkhead: false,
  parkpos: 'back_left',
  output_framerate: 30,
  // The component coerces on write but hands back whatever the database held.
  park_time: '0.5',
  blockedsettings: ['stream_delay_compensation'],
}

let eventHandler: NotificationHandler | undefined

function mockMoonraker(responses: Record<string, unknown> = {}) {
  const moonraker = useMoonrakerStore()
  vi.spyOn(moonraker, 'onNotification').mockImplementation((method, handler) => {
    if (method === 'notify_timelapse_event') eventHandler = handler
    return () => undefined
  })
  return vi.spyOn(moonraker, 'rpcCall').mockImplementation(((method: string) => {
    if (method in responses) {
      const response = responses[method]
      return response instanceof Error ? Promise.reject(response) : Promise.resolve(response)
    }
    if (method === 'machine.timelapse.get_settings') return Promise.resolve(rawSettings)
    if (method === 'machine.timelapse.lastframeinfo') {
      return Promise.resolve({ framecount: 0, lastframefile: '' })
    }
    return Promise.resolve({})
  }) as never)
}

function event(payload: Record<string, unknown>): void {
  eventHandler?.({ jsonrpc: '2.0', method: 'notify_timelapse_event', params: [payload] })
}

describe('timelapse recording store', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.useFakeTimers()
    eventHandler = undefined
    setActivePinia(createPinia())
    useAvailabilityStore().moonrakerConnected({ klippy_connected: true, klippy_state: 'ready' })
  })

  afterEach(() => {
    useTimelapseRecordingStore().stop()
    vi.useRealTimers()
  })

  it('reads the settings and which of them moonraker.conf holds', async () => {
    mockMoonraker()
    const recording = useTimelapseRecordingStore()

    recording.start()
    await vi.waitFor(() => expect(recording.settings).not.toBeNull())

    expect(recording.settings).toMatchObject({
      camera: 'Nozzle',
      park_time: 0.5,
      previewimage: true,
    })
    expect(recording.isBlocked('stream_delay_compensation')).toBe(true)
    expect(recording.isBlocked('park_time')).toBe(false)
  })

  it('re-reads the settings while it is held, since nothing announces a change', async () => {
    const rpcCall = mockMoonraker()
    const recording = useTimelapseRecordingStore()
    recording.start()
    await vi.waitFor(() => expect(recording.settings).not.toBeNull())
    const reads = () =>
      rpcCall.mock.calls.filter(([method]) => method === 'machine.timelapse.get_settings').length

    const before = reads()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(reads()).toBe(before + 1)

    recording.stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reads()).toBe(before + 1)
  })

  it('posts one setting at a time and never one moonraker.conf holds', async () => {
    const rpcCall = mockMoonraker({
      'machine.timelapse.post_settings': { ...rawSettings, parkhead: true },
    })
    const recording = useTimelapseRecordingStore()
    recording.start()
    await vi.waitFor(() => expect(recording.settings).not.toBeNull())

    await expect(recording.setSetting('parkhead', true)).resolves.toBe(true)
    await expect(recording.setSetting('stream_delay_compensation', 0.3)).resolves.toBe(false)

    const posts = rpcCall.mock.calls.filter(
      ([method]) => method === 'machine.timelapse.post_settings',
    )
    expect(posts).toEqual([['machine.timelapse.post_settings', { parkhead: true }]])
    expect(recording.settings?.parkhead).toBe(true)
  })

  it('puts the printer value back when a post fails, and says so', async () => {
    mockMoonraker({ 'machine.timelapse.post_settings': new Error('offline') })
    const recording = useTimelapseRecordingStore()
    recording.start()
    await vi.waitFor(() => expect(recording.settings).not.toBeNull())

    await expect(recording.setSetting('enabled', false)).resolves.toBe(false)

    expect(recording.settings?.enabled).toBe(true)
    expect(useToastsStore().entries).toHaveLength(1)
  })

  it('counts frames as they arrive and keeps the last one', async () => {
    mockMoonraker()
    const recording = useTimelapseRecordingStore()
    recording.start()
    await vi.waitFor(() => expect(recording.settings).not.toBeNull())

    event({ action: 'newframe', status: 'success', frame: '12', framefile: 'frame000012.jpg' })

    expect(recording.frameCount).toBe(12)
    expect(recording.lastFrameUrl).toContain('/server/files/timelapse_frames/frame000012.jpg')
    expect(recording.lastFrameAt).not.toBeNull()
  })

  it('follows a render from its start to its end, whoever started it', async () => {
    mockMoonraker()
    const recording = useTimelapseRecordingStore()
    recording.start()
    await vi.waitFor(() => expect(recording.settings).not.toBeNull())

    event({ action: 'render', status: 'started', framecount: '214', settings: {} })
    expect(recording.render).toMatchObject({ progress: 0, frames: 214 })
    event({ action: 'render', status: 'running', progress: 42 })
    expect(recording.render?.progress).toBe(42)
    // A second request while one runs carries no progress; the last one stands.
    event({ action: 'render', status: 'running', msg: 'render is already running' })
    expect(recording.render?.progress).toBe(42)
    event({ action: 'render', status: 'success', filename: 'timelapse_part_20261203_1430.mp4' })
    expect(recording.render).toBeNull()
    expect(useToastsStore().entries).toHaveLength(0)
  })

  it('reports a failed render, and a skipped one only to whoever asked', async () => {
    mockMoonraker()
    const recording = useTimelapseRecordingStore()
    recording.start()
    await vi.waitFor(() => expect(recording.settings).not.toBeNull())

    event({ action: 'render', status: 'skipped', msg: 'no frames to render' })
    expect(useToastsStore().entries).toHaveLength(0)

    event({ action: 'render', status: 'error', msg: 'ffmpeg exited with 1' })
    expect(useToastsStore().entries[0]?.message).toContain('ffmpeg exited with 1')
  })

  it('renders only between prints, and waits for the outcome without a deadline', async () => {
    const rpcCall = mockMoonraker()
    rpcCall.mockImplementation(((method: string) => {
      // ffmpeg on a Pi: the reply does not come within the test.
      if (method === 'machine.timelapse.render') return new Promise(() => undefined)
      if (method === 'machine.timelapse.lastframeinfo') {
        return Promise.resolve({ framecount: 30, lastframefile: 'frame000030.jpg' })
      }
      return Promise.resolve(rawSettings)
    }) as never)
    const printer = usePrinterStore()
    const recording = useTimelapseRecordingStore()
    recording.start()
    await vi.waitFor(() => expect(recording.frameCount).toBe(30))

    printer.printStats.state = 'paused'
    expect(recording.canRender).toBe(false)
    printer.printStats.state = 'complete'
    await vi.waitFor(() => expect(recording.canRender).toBe(true))

    void recording.startRender()
    expect(recording.isRendering).toBe(true)
    expect(recording.canRender).toBe(false)
    expect(rpcCall).toHaveBeenCalledWith('machine.timelapse.render', undefined, { timeoutMs: null })
  })

  it('stops showing a render once the socket that reported it is gone', async () => {
    mockMoonraker()
    const recording = useTimelapseRecordingStore()
    recording.start()
    await vi.waitFor(() => expect(recording.settings).not.toBeNull())
    event({ action: 'render', status: 'running', progress: 10 })

    useAvailabilityStore().moonrakerConnectionLost()
    await vi.waitFor(() => expect(recording.render).toBeNull())
  })
})

describe('timelapse estimates', () => {
  const settings = readTimelapseSettings({})

  it('adds the held last frames at a fixed rate', () => {
    expect(estimateVideo(214, settings)).toEqual({ seconds: (214 + 5) / 30, fps: 30 })
  })

  it('spreads the frames over the target length within the rate limits', () => {
    const fitted = { ...settings, variable_fps: true, targetlength: 10 }
    expect(estimateVideo(200, fitted)?.fps).toBe(20)
    expect(estimateVideo(20, fitted)?.fps).toBe(5)
    expect(estimateVideo(2000, fitted)?.fps).toBe(60)
  })

  it('has nothing to estimate without frames', () => {
    expect(estimateVideo(0, settings)).toBeNull()
  })
})
