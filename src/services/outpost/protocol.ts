/**
 * Outpost's methods, events and errors as Alabaster calls them. The contract
 * itself is Outpost's `docs/protocol.md`; this file is the typed copy of the
 * part Alabaster uses, and `OUTPOST_PROTOCOL` is the version it was written
 * against. See ADR 0013.
 */

import { MoonrakerRpcError } from '@/services/moonraker/errors'

export const OUTPOST_AGENT = 'outpost'
export const OUTPOST_PROTOCOL = 1

export interface OutpostInfo {
  name: string
  version: string
  protocol: number
  instance: string
  started_at: number
  features: string[]
  methods: string[]
}

export type OutpostIdentity = 'by-id' | 'by-path' | 'node'

export interface OutpostDevice {
  id: string
  identity: OutpostIdentity
  node: string
  name: string
  driver: string
  bus_info: string
  by_id: string | null
  by_path: string | null
  usb: { vendor: string | null; product: string | null; serial: string | null } | null
  shared_serial: boolean
}

export interface OutpostMenuEntry {
  value: number
  label: string
}

/**
 * Integers beyond JavaScript's safe range arrive as decimal strings. Only
 * 64-bit controls produce them, and those are never editable, so a string
 * value is displayed as text and never sent back.
 */
export type OutpostNumber = number | string | null

export interface OutpostControl {
  id: number
  name: string
  type: string
  section: string | null
  minimum: OutpostNumber
  maximum: OutpostNumber
  step: OutpostNumber
  default: OutpostNumber
  value: OutpostNumber
  menu: OutpostMenuEntry[] | null
  flags: string[]
  editable: boolean
  blocked: OutpostBlockReason | null
  problems: string[]
}

export type OutpostBlockReason =
  | 'unparsed'
  | 'unsupported_type'
  | 'disabled'
  | 'read_only'
  | 'busy'
  | 'inactive'
  | 'incomplete_metadata'

export interface OutpostControlsPayload {
  device: string
  revision: number
  observed_at: number
  controls: OutpostControl[]
  diagnostics: string[]
}

export interface OutpostSetResult extends OutpostControlsPayload {
  control: string
  requested: OutpostNumber
  observed: OutpostNumber
  clamped: boolean
}

export interface OutpostDevicesPayload {
  devices: OutpostDevice[]
  observed_at: number
}

export interface OutpostMethods {
  'outpost.info': { args: Record<string, never>; result: OutpostInfo }
  'camera.list_devices': { args: Record<string, never>; result: OutpostDevicesPayload }
  'camera.get_controls': { args: { device: string }; result: OutpostControlsPayload }
  'camera.set_control': {
    args: { device: string; control: string; value: number }
    result: OutpostSetResult
  }
}

export type OutpostMethod = keyof OutpostMethods

export interface OutpostEvents {
  'camera.controls_changed': OutpostControlsPayload
  'camera.devices_changed': OutpostDevicesPayload
}

export type OutpostEvent = keyof OutpostEvents

/** One `notify_agent_event` parameter, for any agent. */
export interface AgentEvent {
  agent: string
  event: string
  data?: unknown
}

export function parseAgentEvent(params: readonly unknown[]): AgentEvent | null {
  const first = params[0]
  if (typeof first !== 'object' || first === null) return null
  const { agent, event, data } = first as Record<string, unknown>
  if (typeof agent !== 'string' || typeof event !== 'string') return null
  return { agent, event, data }
}

/**
 * Outpost's stable reason for a refused call, or null when the failure did not
 * come from Outpost (a dropped socket, a timeout, Moonraker refusing the
 * relay). Moonraker nests the agent's error as its own error's `data`.
 */
export function outpostErrorReason(error: unknown): string | null {
  if (!(error instanceof MoonrakerRpcError)) return null
  const agentError = error.data
  if (typeof agentError !== 'object' || agentError === null) return null
  const data = (agentError as { data?: unknown }).data
  if (typeof data !== 'object' || data === null) return null
  const reason = (data as { reason?: unknown }).reason
  return typeof reason === 'string' ? reason : null
}
