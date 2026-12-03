import { defineStore } from 'pinia'
import { computed, ref, watch, type WatchStopHandle } from 'vue'

import type { MoonrakerCallOptions } from '@/services/moonraker'
import {
  OUTPOST_AGENT,
  OUTPOST_PROTOCOL,
  parseAgentEvent,
  type OutpostEvent,
  type OutpostEvents,
  type OutpostInfo,
  type OutpostMethod,
  type OutpostMethods,
} from '@/services/outpost/protocol'
import { useAvailabilityStore } from '@/stores/availability'
import { useMoonrakerStore } from '@/stores/moonraker'

type EventHandler = (data: unknown) => void

/**
 * Whether the printer's host runs Outpost, and the one way to call it. Outpost
 * is optional (ADR 0013), so `present` is false far more often than it is
 * true, and every feature built on it renders nothing in that case.
 */
export const useOutpostStore = defineStore('outpost', () => {
  const availability = useAvailabilityStore()
  const moonraker = useMoonrakerStore()
  const info = ref<OutpostInfo | null>(null)
  const detected = ref(false)
  let generation = 0
  let started = false
  let stopAvailabilityWatch: WatchStopHandle | null = null
  let stopAgentEvents: (() => void) | null = null
  let stopPrinterChangeReset: (() => void) | null = null
  const eventHandlers = new Map<string, Set<EventHandler>>()

  const present = computed(() => info.value !== null && info.value.protocol === OUTPOST_PROTOCOL)
  /** Connected, but speaking a protocol this build was not written against. */
  const unsupported = computed(
    () => info.value !== null && info.value.protocol !== OUTPOST_PROTOCOL,
  )

  function call<Method extends OutpostMethod>(
    method: Method,
    args: OutpostMethods[Method]['args'],
    options?: MoonrakerCallOptions,
  ): Promise<OutpostMethods[Method]['result']> {
    return moonraker.rpcCall(
      'server.extensions.request',
      { agent: OUTPOST_AGENT, method, arguments: args },
      options,
    ) as Promise<OutpostMethods[Method]['result']>
  }

  async function detect(): Promise<void> {
    const current = ++generation
    try {
      const { agents } = await moonraker.rpcCall('server.extensions.list')
      if (current !== generation) return
      if (!agents.some((agent) => agent.name === OUTPOST_AGENT)) {
        info.value = null
        return
      }
      const result = await call('outpost.info', {})
      if (current === generation) info.value = result
    } catch {
      // A Moonraker without the extensions component refuses the list, which
      // is the same answer as no Outpost.
      if (current === generation) info.value = null
    } finally {
      if (current === generation) detected.value = true
    }
  }

  function onEvent<Event extends OutpostEvent>(
    event: Event,
    handler: (data: OutpostEvents[Event]) => void,
  ): () => void {
    const handlers = eventHandlers.get(event) ?? new Set<EventHandler>()
    handlers.add(handler as EventHandler)
    eventHandlers.set(event, handlers)
    return () => handlers.delete(handler as EventHandler)
  }

  function handleAgentEvent(params: readonly unknown[]): void {
    const event = parseAgentEvent(params)
    if (!event || event.agent !== OUTPOST_AGENT) return
    if (event.event === 'connected') {
      void detect()
      return
    }
    if (event.event === 'disconnected') {
      generation += 1
      info.value = null
      return
    }
    for (const handler of eventHandlers.get(event.event) ?? []) handler(event.data)
  }

  /** Another machine's host may run a different Outpost, or none. */
  function printerChanged(): void {
    generation += 1
    info.value = null
    detected.value = false
  }

  function start(): void {
    if (started) return
    started = true
    stopPrinterChangeReset = moonraker.onPrinterChange(printerChanged)
    stopAvailabilityWatch = watch(
      () => availability.isMoonrakerConnected,
      (isConnected) => {
        if (isConnected) void detect()
      },
      { immediate: true },
    )
    try {
      stopAgentEvents = moonraker.onNotification('notify_agent_event', (notification) =>
        handleAgentEvent(notification.params),
      )
    } catch {
      stopAgentEvents = null
    }
  }

  function stop(): void {
    if (!started) return
    started = false
    generation += 1
    stopAvailabilityWatch?.()
    stopAvailabilityWatch = null
    stopAgentEvents?.()
    stopAgentEvents = null
    stopPrinterChangeReset?.()
    stopPrinterChangeReset = null
  }

  return { info, detected, present, unsupported, call, onEvent, detect, start, stop }
})
