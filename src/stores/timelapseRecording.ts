import { defineStore } from 'pinia'
import { computed, ref, watch, type WatchStopHandle } from 'vue'

import { i18n } from '@/i18n'
import { moonrakerFileUrl, type JsonRpcNotification } from '@/services/moonraker'
import { useAvailabilityStore } from '@/stores/availability'
import { useMoonrakerStore } from '@/stores/moonraker'
import { usePrinterStore } from '@/stores/printer'
import { useToastsStore } from '@/stores/toasts'
import { isRecord } from '@/utils/records'

/**
 * moonraker-timelapse's recording side: its settings, the frames of the print
 * being recorded, and rendering. The finished videos are `timelapse.ts`.
 *
 * Settings have no change notification, so they are re-read on connect, when a
 * surface showing them mounts, and every 30 s while one is mounted — another
 * interface can change them at any time. Frames and renders do notify, through
 * `notify_timelapse_event`.
 *
 * `blockedsettings` names the settings `moonraker.conf` sets. The component
 * still accepts a write to one and keeps it until Moonraker restarts, when the
 * file wins again, so refusing those writes is this store's job.
 */

export const timelapseModes = ['layermacro', 'hyperlapse'] as const
export type TimelapseMode = (typeof timelapseModes)[number]

export const timelapseParkPositions = [
  'back_left',
  'back_right',
  'front_left',
  'front_right',
  'center',
  'x_only',
  'y_only',
  'custom',
] as const
export type TimelapseParkPosition = (typeof timelapseParkPositions)[number]

/** The positions that read the custom coordinates, and which of them. */
export const parkCoordinatesFor: Record<TimelapseParkPosition, readonly ('x' | 'y' | 'dz')[]> = {
  back_left: [],
  back_right: [],
  front_left: [],
  front_right: [],
  center: [],
  x_only: ['x', 'dz'],
  y_only: ['y', 'dz'],
  custom: ['x', 'y', 'dz'],
}

const booleanKeys = [
  'enabled',
  'gcode_verbose',
  'parkhead',
  'fw_retract',
  'autorender',
  'saveframes',
  'variable_fps',
  'previewimage',
] as const

const numberKeys = [
  'stream_delay_compensation',
  'park_custom_pos_x',
  'park_custom_pos_y',
  'park_custom_pos_dz',
  'park_travel_speed',
  'park_retract_speed',
  'park_extrude_speed',
  'park_retract_distance',
  'park_extrude_distance',
  'park_time',
  'hyperlapse_cycle',
  'constant_rate_factor',
  'output_framerate',
  'targetlength',
  'variable_fps_min',
  'variable_fps_max',
  'duplicatelastframe',
] as const

/** `camera` is a webcam's name, which is what the component looks cameras up by; empty means the first. */
const stringKeys = ['camera', 'pixelformat', 'time_format_code', 'extraoutputparams'] as const

type BooleanKey = (typeof booleanKeys)[number]
type NumberKey = (typeof numberKeys)[number]
type StringKey = (typeof stringKeys)[number]

export type TimelapseSettings = Record<BooleanKey, boolean> &
  Record<NumberKey, number> &
  Record<StringKey, string> & {
    mode: TimelapseMode
    parkpos: TimelapseParkPosition
  }

export type TimelapseSettingKey = keyof TimelapseSettings

/** The component's own defaults, for a field a response leaves out. */
const componentDefaults: TimelapseSettings = {
  enabled: true,
  gcode_verbose: false,
  parkhead: false,
  fw_retract: false,
  autorender: true,
  saveframes: false,
  variable_fps: false,
  previewimage: true,
  stream_delay_compensation: 0.05,
  park_custom_pos_x: 10,
  park_custom_pos_y: 10,
  park_custom_pos_dz: 0,
  park_travel_speed: 100,
  park_retract_speed: 15,
  park_extrude_speed: 15,
  park_retract_distance: 1,
  park_extrude_distance: 1,
  park_time: 0.1,
  hyperlapse_cycle: 30,
  constant_rate_factor: 23,
  output_framerate: 30,
  targetlength: 10,
  variable_fps_min: 5,
  variable_fps_max: 60,
  duplicatelastframe: 5,
  mode: 'layermacro',
  parkpos: 'back_left',
  camera: '',
  pixelformat: 'yuv420p',
  time_format_code: '%Y%m%d_%H%M',
  extraoutputparams: '',
}

function readNumber(value: unknown): number | null {
  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : null
}

export function readTimelapseSettings(raw: Record<string, unknown>): TimelapseSettings {
  const settings = { ...componentDefaults }
  for (const key of booleanKeys) {
    if (typeof raw[key] === 'boolean') settings[key] = raw[key]
  }
  for (const key of numberKeys) {
    const value = readNumber(raw[key])
    if (value !== null) settings[key] = value
  }
  if (timelapseModes.includes(raw.mode as TimelapseMode)) settings.mode = raw.mode as TimelapseMode
  if (timelapseParkPositions.includes(raw.parkpos as TimelapseParkPosition)) {
    settings.parkpos = raw.parkpos as TimelapseParkPosition
  }
  for (const key of stringKeys) {
    if (typeof raw[key] === 'string') settings[key] = raw[key]
  }
  return settings
}

function readBlocked(raw: Record<string, unknown>): ReadonlySet<string> {
  const list = raw.blockedsettings
  return new Set(Array.isArray(list) ? list.filter((key) => typeof key === 'string') : [])
}

/**
 * The video's length and frame rate before it is rendered, by the component's
 * own rule: a fixed rate, or the frames spread over the target length within
 * the minimum and maximum rate. The duplicated last frames count toward it.
 */
export function estimateVideo(
  frames: number,
  settings: TimelapseSettings,
): { seconds: number; fps: number } | null {
  if (frames <= 0) return null
  const fps = settings.variable_fps
    ? Math.max(
        Math.min(frames / Math.max(settings.targetlength, 1), settings.variable_fps_max),
        settings.variable_fps_min,
      )
    : settings.output_framerate
  if (fps <= 0) return null
  return { seconds: (frames + Math.max(settings.duplicatelastframe, 0)) / fps, fps }
}

export interface TimelapseRender {
  /** Whole percent once ffmpeg has reported it; null between the start and its first line. */
  progress: number | null
  frames: number | null
  /** Milliseconds, local clock. */
  startedAt: number
}

const settingsPollMs = 30_000
/** Every-layer mode with this many layers printed and no frame means the slicer is not set up. */
export const missingFramesLayer = 6

export const useTimelapseRecordingStore = defineStore('timelapseRecording', () => {
  const availability = useAvailabilityStore()
  const moonraker = useMoonrakerStore()
  const printer = usePrinterStore()
  const toasts = useToastsStore()

  const settings = ref<TimelapseSettings | null>(null)
  const blocked = ref<ReadonlySet<string>>(new Set())
  const loadFailed = ref(false)
  const frameCount = ref(0)
  const lastFrameFile = ref('')
  /** When this page saw the last frame arrive; null for one already there when it loaded. */
  const lastFrameAt = ref<number | null>(null)
  const render = ref<TimelapseRender | null>(null)

  let consumers = 0
  let generation = 0
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let stopNotifications: (() => void) | null = null
  let stopWatches: WatchStopHandle[] = []
  let stopPrinterChangeReset: (() => void) | null = null

  const isRendering = computed(() => render.value !== null)
  const lastFrameUrl = computed(() => {
    if (!lastFrameFile.value) return null
    try {
      return moonrakerFileUrl('timelapse_frames', lastFrameFile.value, moonraker.endpoint)
    } catch {
      return null
    }
  })
  const estimate = computed(() =>
    settings.value ? estimateVideo(frameCount.value, settings.value) : null,
  )
  /**
   * Refused during a print, paused or not: rendering mid-print leaves the
   * component's frame counter raised by the duplicated last frames, so the
   * final render most likely stops at the gap that leaves.
   */
  const canRender = computed(
    () =>
      availability.isMoonrakerConnected &&
      !printer.hasActivePrint &&
      !isRendering.value &&
      frameCount.value > 0,
  )

  function isBlocked(key: TimelapseSettingKey): boolean {
    return blocked.value.has(key)
  }

  function applySettings(raw: unknown): void {
    if (!isRecord(raw)) return
    settings.value = readTimelapseSettings(raw)
    blocked.value = readBlocked(raw)
    loadFailed.value = false
  }

  async function loadSettings(): Promise<void> {
    if (!availability.isMoonrakerConnected) return
    const current = generation
    try {
      const result = await moonraker.rpcCall('machine.timelapse.get_settings')
      if (current === generation) applySettings(result)
    } catch {
      if (current === generation) loadFailed.value = true
    }
  }

  async function loadFrameInfo(): Promise<void> {
    if (!availability.isMoonrakerConnected) return
    const current = generation
    try {
      const result = await moonraker.rpcCall('machine.timelapse.lastframeinfo')
      if (current !== generation) return
      const count = readNumber(result.framecount) ?? 0
      if (count !== frameCount.value || result.lastframefile !== lastFrameFile.value) {
        lastFrameAt.value = null
      }
      frameCount.value = count
      lastFrameFile.value = typeof result.lastframefile === 'string' ? result.lastframefile : ''
    } catch {
      // Without the count the panel shows no frames, which is what it can vouch for.
    }
  }

  function refresh(): void {
    void loadSettings()
    void loadFrameInfo()
  }

  /**
   * Shown at once and posted on its own. A failure puts the printer's value
   * back and says so; it is never retried, since the reconnect that follows
   * one re-reads the settings instead.
   */
  async function setSetting<Key extends TimelapseSettingKey>(
    key: Key,
    value: TimelapseSettings[Key],
  ): Promise<boolean> {
    const current = settings.value
    if (!current || isBlocked(key) || !availability.isMoonrakerConnected) return false
    if (current[key] === value) return true
    settings.value = { ...current, [key]: value }
    try {
      const result = await moonraker.rpcCall('machine.timelapse.post_settings', { [key]: value })
      applySettings(result)
      return true
    } catch (error) {
      if (settings.value?.[key] === value)
        settings.value = { ...settings.value, [key]: current[key] }
      toasts.pushError(error)
      return false
    }
  }

  async function startRender(): Promise<void> {
    if (!canRender.value) return
    render.value = { progress: null, frames: frameCount.value, startedAt: Date.now() }
    try {
      // Progress and the outcome arrive as notifications; the reply waits for ffmpeg.
      await moonraker.rpcCall('machine.timelapse.render', undefined, { timeoutMs: null })
    } catch (error) {
      if (render.value?.progress === null) {
        render.value = null
        toasts.pushError(error)
      }
    }
  }

  function handleEvent(notification: JsonRpcNotification): void {
    const payload = Array.isArray(notification.params) ? notification.params[0] : null
    if (!isRecord(payload)) return

    if (payload.action === 'newframe' && payload.status === 'success') {
      frameCount.value = readNumber(payload.frame) ?? frameCount.value + 1
      if (typeof payload.framefile === 'string') lastFrameFile.value = payload.framefile
      lastFrameAt.value = Date.now()
      return
    }
    if (payload.action !== 'render') return

    const message = typeof payload.msg === 'string' ? payload.msg : ''
    switch (payload.status) {
      case 'started':
        render.value = {
          progress: 0,
          frames: readNumber(payload.framecount),
          startedAt: render.value?.startedAt ?? Date.now(),
        }
        break
      case 'running': {
        const progress = readNumber(payload.progress)
        render.value = {
          progress: progress ?? render.value?.progress ?? null,
          frames: render.value?.frames ?? null,
          startedAt: render.value?.startedAt ?? Date.now(),
        }
        break
      }
      case 'success':
        render.value = null
        break
      case 'skipped':
      case 'error': {
        // Autorender skipping a print with no frames is not news to anyone who did not ask.
        const asked = render.value !== null
        render.value = null
        if (payload.status === 'skipped' && !asked) break
        toasts.push(
          i18n.global.t('timelapse.recording.renderFailed', {
            message: message || i18n.global.t('timelapse.recording.renderFailedFallback'),
          }),
        )
        break
      }
    }
  }

  function printerChanged(): void {
    generation += 1
    settings.value = null
    blocked.value = new Set()
    loadFailed.value = false
    frameCount.value = 0
    lastFrameFile.value = ''
    lastFrameAt.value = null
    render.value = null
  }

  /** Counted, so the page and the Settings card can each hold it while mounted. */
  function start(): void {
    consumers += 1
    if (consumers > 1) {
      refresh()
      return
    }
    stopPrinterChangeReset = moonraker.onPrinterChange(printerChanged)
    try {
      stopNotifications = moonraker.onNotification('notify_timelapse_event', handleEvent)
    } catch {
      stopNotifications = null
    }
    stopWatches = [
      watch(
        () => availability.isMoonrakerConnected,
        (connected) => {
          // A render's notifications are lost with the socket; it is not shown as running blind.
          if (connected) refresh()
          else render.value = null
        },
        { immediate: true },
      ),
      // A new print clears the frames without telling anyone.
      watch(
        () => printer.printStats.state,
        () => void loadFrameInfo(),
      ),
    ]
    pollTimer = setInterval(() => void loadSettings(), settingsPollMs)
  }

  function stop(): void {
    if (consumers === 0) return
    consumers -= 1
    if (consumers > 0) return
    generation += 1
    render.value = null
    stopNotifications?.()
    stopNotifications = null
    for (const stopWatch of stopWatches) stopWatch()
    stopWatches = []
    stopPrinterChangeReset?.()
    stopPrinterChangeReset = null
    if (pollTimer) clearInterval(pollTimer)
    pollTimer = null
  }

  return {
    settings,
    blocked,
    loadFailed,
    frameCount,
    lastFrameFile,
    lastFrameAt,
    lastFrameUrl,
    render,
    isRendering,
    estimate,
    canRender,
    isBlocked,
    refresh,
    setSetting,
    startRender,
    start,
    stop,
  }
})
