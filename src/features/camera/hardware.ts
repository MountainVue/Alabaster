/**
 * How a camera's V4L2 controls, as Outpost reports them, become the Camera
 * hardware section of the camera editor. Everything about a control's range,
 * step, default and menu comes from the driver; this file only decides where a
 * control sits, what it is called, and the unit it is shown in. See ADR 0013.
 *
 * Controls are matched by the kernel's own control names. The older names in
 * each group (`exposure_auto`, `focus_auto`, …) are what kernels before 5.x and
 * some vendor drivers still report for the same control.
 */

import type { OutpostControl } from '@/services/outpost/protocol'

export type HardwareGroupKey =
  'exposure' | 'focus' | 'whiteBalance' | 'image' | 'antiFlicker' | 'other'

interface KnownControl {
  group: Exclude<HardwareGroupKey, 'other'>
  /** The translation key under `cameras.hardware.controls`. */
  label: string
}

const knownControls: Record<string, KnownControl> = {
  auto_exposure: { group: 'exposure', label: 'exposureMode' },
  exposure_auto: { group: 'exposure', label: 'exposureMode' },
  exposure_time_absolute: { group: 'exposure', label: 'exposureTime' },
  exposure_absolute: { group: 'exposure', label: 'exposureTime' },
  exposure_dynamic_framerate: { group: 'exposure', label: 'dynamicFramerate' },
  exposure_auto_priority: { group: 'exposure', label: 'dynamicFramerate' },
  focus_automatic_continuous: { group: 'focus', label: 'autofocus' },
  focus_auto: { group: 'focus', label: 'autofocus' },
  focus_absolute: { group: 'focus', label: 'focusPosition' },
  white_balance_automatic: { group: 'whiteBalance', label: 'autoWhiteBalance' },
  white_balance_temperature_auto: { group: 'whiteBalance', label: 'autoWhiteBalance' },
  white_balance_temperature: { group: 'whiteBalance', label: 'colorTemperature' },
  brightness: { group: 'image', label: 'brightness' },
  contrast: { group: 'image', label: 'contrast' },
  saturation: { group: 'image', label: 'saturation' },
  hue: { group: 'image', label: 'hue' },
  gamma: { group: 'image', label: 'gamma' },
  gain: { group: 'image', label: 'gain' },
  sharpness: { group: 'image', label: 'sharpness' },
  backlight_compensation: { group: 'image', label: 'backlightCompensation' },
  power_line_frequency: { group: 'antiFlicker', label: 'powerLineFrequency' },
}

const groupOrder: readonly HardwareGroupKey[] = [
  'exposure',
  'focus',
  'whiteBalance',
  'image',
  'antiFlicker',
  'other',
]

/**
 * An automatic mode is listed directly above the value it governs, so the
 * reason a value is greyed out is the row right above it. Names not listed
 * keep the driver's order after these.
 */
const orderWithinGroup = Object.keys(knownControls)

/**
 * Controls a reader can do nothing about are left out: a type the editor has
 * no control for, a line Outpost could not parse, a control the driver
 * disabled for good. A control that is only blocked for now — inactive in the
 * current mode, held while streaming — stays visible with its reason.
 */
function isShown(control: OutpostControl): boolean {
  if (typeof control.value !== 'number') return false
  if (!['int', 'bool', 'menu', 'intmenu'].includes(control.type)) return false
  if (
    control.type === 'int' &&
    (typeof control.minimum !== 'number' || typeof control.maximum !== 'number')
  ) {
    return false
  }
  if (control.editable) return true
  return control.blocked === 'inactive' || control.blocked === 'busy'
}

export interface HardwareGroup {
  key: HardwareGroupKey
  controls: OutpostControl[]
}

export function groupControls(controls: readonly OutpostControl[]): HardwareGroup[] {
  const groups = new Map<HardwareGroupKey, OutpostControl[]>()
  for (const control of controls) {
    if (!isShown(control)) continue
    const key = knownControls[control.name]?.group ?? 'other'
    groups.set(key, [...(groups.get(key) ?? []), control])
  }
  const rank = (name: string) => {
    const index = orderWithinGroup.indexOf(name)
    return index === -1 ? Number.MAX_SAFE_INTEGER : index
  }
  return groupOrder.flatMap((key) => {
    const members = groups.get(key)
    if (!members) return []
    const sorted = members
      .map((control, index) => ({ control, index }))
      .sort((a, b) => rank(a.control.name) - rank(b.control.name) || a.index - b.index)
      .map(({ control }) => control)
    return [{ key, controls: sorted }]
  })
}

/**
 * The controls the owner hid for one camera, read from its
 * `extra_data.alabasterHiddenControls`. A camera can report a control its
 * firmware ignores — a fixed-focus lens advertising autofocus, with the driver
 * accepting every write — and nothing in V4L2 tells it from a working one, so
 * the list is the owner's and only ever names controls by their kernel name.
 */
export function hiddenControlNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((name): name is string => typeof name === 'string'))]
}

/** The translation key for a known control, or null for one only the driver names. */
export function controlLabelKey(name: string): string | null {
  const known = knownControls[name]
  return known ? `cameras.hardware.controls.${known.label}` : null
}

/** A control only the driver names, made readable: `pan_absolute` → `pan absolute`. */
export function driverControlLabel(name: string): string {
  return name.replace(/_/g, ' ')
}

/**
 * How a raw device value is shown. Exposure is counted in 100 µs steps by
 * every UVC camera, which nobody reads; milliseconds are what a shutter is
 * thought of in.
 */
export interface DisplayScale {
  /** Raw value per displayed unit. */
  factor: number
  /** Translation key of the unit, or null for a plain number. */
  unit: string | null
  /**
   * The far end of the drag span in displayed units, where the driver's range
   * is mostly values nobody picks. The typed field still accepts the full range.
   */
  trackMax: number | null
}

export function displayScale(name: string): DisplayScale {
  if (name === 'exposure_time_absolute' || name === 'exposure_absolute') {
    return { factor: 10, unit: 'cameras.hardware.units.milliseconds', trackMax: 100 }
  }
  if (name === 'white_balance_temperature') {
    return { factor: 1, unit: 'cameras.hardware.units.kelvin', trackMax: null }
  }
  return { factor: 1, unit: null, trackMax: null }
}

const exposureModeKeys: Record<number, string> = {
  0: 'cameras.hardware.exposureModes.auto',
  1: 'cameras.hardware.exposureModes.manual',
  2: 'cameras.hardware.exposureModes.shutterPriority',
  3: 'cameras.hardware.exposureModes.aperturePriority',
}

const powerLineKeys: Record<number, string> = {
  0: 'cameras.hardware.powerLine.off',
  1: 'cameras.hardware.powerLine.hz50',
  2: 'cameras.hardware.powerLine.hz60',
  3: 'cameras.hardware.powerLine.auto',
}

/**
 * The translation key for a menu entry the kernel standardises, or null to
 * show the driver's own label. Only the standard controls' values have a
 * fixed meaning; a vendor menu's entries are whatever its driver says.
 */
export function menuEntryKey(control: string, value: number): string | null {
  if (control === 'auto_exposure' || control === 'exposure_auto') {
    return exposureModeKeys[value] ?? null
  }
  if (control === 'power_line_frequency') return powerLineKeys[value] ?? null
  return null
}

const MANUAL_EXPOSURE = 1
const SHUTTER_PRIORITY = 2

const manualCounterparts: Record<
  string,
  { readonly names: readonly string[]; manual: (value: number) => boolean }
> = {
  focus_automatic_continuous: { names: ['focus_absolute'], manual: (value) => value === 0 },
  focus_auto: { names: ['focus_absolute'], manual: (value) => value === 0 },
  white_balance_automatic: { names: ['white_balance_temperature'], manual: (value) => value === 0 },
  white_balance_temperature_auto: {
    names: ['white_balance_temperature'],
    manual: (value) => value === 0,
  },
  auto_exposure: {
    names: ['exposure_time_absolute', 'exposure_absolute'],
    manual: (value) => value === MANUAL_EXPOSURE || value === SHUTTER_PRIORITY,
  },
  exposure_auto: {
    names: ['exposure_time_absolute', 'exposure_absolute'],
    manual: (value) => value === MANUAL_EXPOSURE || value === SHUTTER_PRIORITY,
  },
}

/**
 * The control an automatic mode hands back to the reader when this write
 * switches it off, or null when the write leaves it automatic. Its value on
 * screen is written straight after the mode, so the camera takes the value
 * the reader can see rather than whatever the automatic mode left behind.
 */
export function manualCounterpart(
  name: string,
  value: number,
  siblings: readonly OutpostControl[],
): OutpostControl | null {
  const pair = manualCounterparts[name]
  if (!pair?.manual(value)) return null
  return siblings.find((item) => pair.names.includes(item.name)) ?? null
}

/**
 * Why an inactive control is inactive, as the control that governs it. The
 * kernel flags a value inactive while its automatic mode owns it, so the
 * explanation names that mode rather than the flag.
 */
export type InactiveReason =
  | { kind: 'exposureMode'; mode: number }
  | { kind: 'autofocus' }
  | { kind: 'autoWhiteBalance' }
  | { kind: 'mode' }

export function inactiveReason(
  control: OutpostControl,
  siblings: readonly OutpostControl[],
): InactiveReason {
  const value = (name: string) => siblings.find((item) => item.name === name)?.value
  if (control.name === 'exposure_time_absolute' || control.name === 'exposure_absolute') {
    const mode = value('auto_exposure') ?? value('exposure_auto')
    if (typeof mode === 'number' && mode !== MANUAL_EXPOSURE) return { kind: 'exposureMode', mode }
  }
  if (control.name === 'focus_absolute') return { kind: 'autofocus' }
  if (control.name === 'white_balance_temperature') return { kind: 'autoWhiteBalance' }
  return { kind: 'mode' }
}
