import { defineStore } from 'pinia'
import { reactive, ref, watch, type WatchStopHandle } from 'vue'

import { MoonrakerRequestTimeoutError } from '@/services/moonraker'
import {
  outpostErrorReason,
  type OutpostControl,
  type OutpostControlsPayload,
  type OutpostDevice,
} from '@/services/outpost/protocol'
import { useMoonrakerStore } from '@/stores/moonraker'
import { useOutpostStore } from '@/stores/outpost'

/** How often a control surface on screen re-reads, since changes made outside Outpost report nothing. */
export const CONTROLS_POLL_MS = 2000
/** The most often one dragged control is written. The final value is always sent. */
export const WRITE_INTERVAL_MS = 150
/**
 * A write is a re-read, a write and a second re-read on the host, each bounded
 * by Outpost's own five-second deadline, so this only fires when the relay
 * itself is lost.
 */
const WRITE_TIMEOUT_MS = 20_000

export interface DeviceControls {
  payload: OutpostControlsPayload | null
  /** The last read failed; `payload`, if any, is from before it. */
  stale: boolean
  /** Outpost's reason for the failed read, when it gave one. */
  reason: string | null
}

export type WriteStatus = 'pending' | 'failed' | 'unknown' | 'clamped'

/**
 * A write the camera has not confirmed as asked. `failed` carries Outpost's
 * reason; `unknown` means the reply never came, so whether the camera took the
 * value is not known until the next read; `clamped` means it took a different
 * value, which `observed` holds.
 */
export interface ControlWrite {
  value: number
  status: WriteStatus
  reason: string | null
  observed: number | null
}

/** A second control written once the first write is confirmed. */
export interface FollowUpWrite {
  control: string
  value: number
}

interface WriteSlot {
  queued: number | null
  /** Sent after `queued` lands; a newer value replaces both. */
  followUp: FollowUpWrite | null
  inFlight: boolean
  timer: ReturnType<typeof setTimeout> | null
  lastSentAt: number
}

function writeKey(device: string, control: string): string {
  return `${device}\u0000${control}`
}

export const useCameraControlsStore = defineStore('cameraControls', () => {
  const moonraker = useMoonrakerStore()
  const outpost = useOutpostStore()
  const devices = ref<OutpostDevice[]>([])
  const devicesLoaded = ref(false)
  const controls = reactive<Record<string, DeviceControls>>({})
  const writes = reactive<Record<string, ControlWrite>>({})
  const slots = new Map<string, WriteSlot>()
  const watchers = new Map<string, number>()
  const pollTimers = new Map<string, ReturnType<typeof setInterval>>()
  let generation = 0
  let started = false
  let stopPresenceWatch: WatchStopHandle | null = null
  let stopInstanceWatch: WatchStopHandle | null = null
  let stopPrinterChangeReset: (() => void) | null = null
  const stopEvents: Array<() => void> = []

  function deviceById(id: string): OutpostDevice | null {
    return devices.value.find((device) => device.id === id) ?? null
  }

  function control(device: string, name: string): OutpostControl | null {
    return controls[device]?.payload?.controls.find((item) => item.name === name) ?? null
  }

  function writeFor(device: string, name: string): ControlWrite | null {
    return writes[writeKey(device, name)] ?? null
  }

  async function refreshDevices(): Promise<void> {
    const current = generation
    try {
      const result = await outpost.call('camera.list_devices', {})
      if (current !== generation) return
      devices.value = result.devices
      devicesLoaded.value = true
    } catch {
      // The last list stays: a camera that was there a moment ago is more
      // useful listed than an empty picker, and the controls' own reads say
      // whether it still answers.
    }
  }

  /**
   * Outpost numbers reads within one run; a payload older than the one already
   * shown is a reply that lost a race with a newer read or write.
   */
  function apply(payload: OutpostControlsPayload): void {
    const existing = controls[payload.device]
    if (existing?.payload && existing.payload.revision > payload.revision) return
    controls[payload.device] = { payload, stale: false, reason: null }
  }

  async function read(device: string): Promise<void> {
    const current = generation
    try {
      const payload = await outpost.call('camera.get_controls', { device })
      if (current === generation) apply(payload)
    } catch (error) {
      if (current !== generation) return
      const existing = controls[device]
      controls[device] = {
        payload: existing?.payload ?? null,
        stale: true,
        reason: outpostErrorReason(error),
      }
    }
  }

  function poll(device: string): void {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    if (!outpost.present) return
    void read(device)
  }

  /**
   * Keeps one device's controls current while a surface shows them. Returns
   * the release; the last release stops the polling.
   */
  function watchDevice(device: string): () => void {
    watchers.set(device, (watchers.get(device) ?? 0) + 1)
    if (!pollTimers.has(device)) {
      poll(device)
      pollTimers.set(
        device,
        setInterval(() => poll(device), CONTROLS_POLL_MS),
      )
    }
    let released = false
    return () => {
      if (released) return
      released = true
      const remaining = (watchers.get(device) ?? 1) - 1
      if (remaining > 0) {
        watchers.set(device, remaining)
        return
      }
      watchers.delete(device)
      const timer = pollTimers.get(device)
      if (timer) clearInterval(timer)
      pollTimers.delete(device)
    }
  }

  function slotFor(key: string): WriteSlot {
    let slot = slots.get(key)
    if (!slot) {
      slot = {
        queued: null,
        followUp: null,
        inFlight: false,
        timer: null,
        lastSentAt: -Infinity,
      }
      slots.set(key, slot)
    }
    return slot
  }

  function schedule(device: string, name: string, slot: WriteSlot): void {
    if (slot.inFlight || slot.timer !== null || slot.queued === null) return
    const wait = Math.max(0, slot.lastSentAt + WRITE_INTERVAL_MS - Date.now())
    slot.timer = setTimeout(() => {
      slot.timer = null
      void send(device, name, slot)
    }, wait)
  }

  async function send(device: string, name: string, slot: WriteSlot): Promise<void> {
    const value = slot.queued
    if (value === null) return
    const followUp = slot.followUp
    const key = writeKey(device, name)
    const current = generation
    slot.queued = null
    slot.followUp = null
    slot.inFlight = true
    slot.lastSentAt = Date.now()
    writes[key] = { value, status: 'pending', reason: null, observed: null }
    try {
      const result = await outpost.call(
        'camera.set_control',
        { device, control: name, value },
        { timeoutMs: WRITE_TIMEOUT_MS },
      )
      if (current !== generation) return
      apply(result)
      if (slot.queued !== null) return
      if (result.clamped && typeof result.observed === 'number') {
        writes[key] = { value, status: 'clamped', reason: null, observed: result.observed }
      } else {
        delete writes[key]
      }
      if (followUp) setControl(device, followUp.control, followUp.value)
    } catch (error) {
      if (current !== generation) return
      const reason = outpostErrorReason(error)
      // A refused or lost write is not retried, and nor is anything that was
      // queued behind it: the reader decides whether to try again.
      slot.queued = null
      slot.followUp = null
      writes[key] = {
        value,
        status:
          reason === null &&
          (error instanceof MoonrakerRequestTimeoutError || !moonraker.isConnected)
            ? 'unknown'
            : 'failed',
        reason,
        observed: null,
      }
      void read(device)
    } finally {
      if (current === generation) {
        slot.inFlight = false
        schedule(device, name, slot)
      }
    }
  }

  /**
   * Writes a raw device value. Called on every input event of a dragged
   * slider; at most one write per control is sent per `WRITE_INTERVAL_MS`,
   * and the latest value is always the last one sent. `followUp` is written
   * only once this value is confirmed, for a value its own control's mode
   * refuses until then.
   */
  function setControl(
    device: string,
    name: string,
    value: number,
    followUp: FollowUpWrite | null = null,
  ): void {
    const key = writeKey(device, name)
    const slot = slotFor(key)
    slot.queued = value
    slot.followUp = followUp
    writes[key] = { value, status: 'pending', reason: null, observed: null }
    schedule(device, name, slot)
  }

  function dismissWrite(device: string, name: string): void {
    const key = writeKey(device, name)
    if (writes[key]?.status !== 'pending') delete writes[key]
  }

  function clear(): void {
    generation += 1
    for (const slot of slots.values()) if (slot.timer) clearTimeout(slot.timer)
    slots.clear()
    devices.value = []
    devicesLoaded.value = false
    for (const key of Object.keys(controls)) delete controls[key]
    for (const key of Object.keys(writes)) delete writes[key]
  }

  function start(): void {
    if (started) return
    started = true
    stopPrinterChangeReset = moonraker.onPrinterChange(clear)
    stopPresenceWatch = watch(
      () => outpost.present,
      (present) => {
        if (!present) return
        void refreshDevices()
        for (const device of watchers.keys()) void read(device)
      },
      { immediate: true },
    )
    // A restarted Outpost numbers its reads from one again, so revisions from
    // the previous run would make every new payload look stale.
    stopInstanceWatch = watch(
      () => outpost.info?.instance,
      (instance, previous) => {
        if (instance && previous && instance !== previous) {
          for (const key of Object.keys(controls)) delete controls[key]
        }
      },
    )
    stopEvents.push(
      outpost.onEvent('camera.controls_changed', (payload) => apply(payload)),
      outpost.onEvent('camera.devices_changed', (payload) => {
        devices.value = payload.devices
        devicesLoaded.value = true
      }),
    )
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange)
    }
  }

  function onVisibilityChange(): void {
    if (document.visibilityState !== 'visible') return
    for (const device of watchers.keys()) poll(device)
  }

  function stop(): void {
    if (!started) return
    started = false
    stopPresenceWatch?.()
    stopPresenceWatch = null
    stopInstanceWatch?.()
    stopInstanceWatch = null
    stopPrinterChangeReset?.()
    stopPrinterChangeReset = null
    for (const release of stopEvents.splice(0)) release()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
    for (const timer of pollTimers.values()) clearInterval(timer)
    pollTimers.clear()
    watchers.clear()
    clear()
  }

  return {
    devices,
    devicesLoaded,
    controls,
    writes,
    deviceById,
    control,
    writeFor,
    refreshDevices,
    read,
    watchDevice,
    setControl,
    dismissWrite,
    start,
    stop,
  }
})
