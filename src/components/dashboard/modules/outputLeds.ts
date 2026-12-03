import type { ConfiguredLed } from '@/stores/printerConfig'
import type { LedColor } from '@/stores/telemetry'

export const ledOff: LedColor = { red: 0, green: 0, blue: 0, white: 0 }

export function isLedOn(color: LedColor | undefined): boolean {
  if (!color) return false
  return color.red + color.green + color.blue + color.white > 0
}

/**
 * What the switch turns a never-lit LED on to: plain white, from the white
 * channel where the LED has one, since that is the light an RGBW strip is
 * usually fitted for.
 */
export function defaultLedColor(led: ConfiguredLed): LedColor {
  return led.channels.includes('W')
    ? { ...ledOff, white: 1 }
    : { red: 1, green: 1, blue: 1, white: 0 }
}

function byte(fraction: number): number {
  return Math.round(Math.min(1, Math.max(0, fraction)) * 255)
}

/**
 * The swatch's face: the light the LED gives off, so a white channel brightens
 * the red, green and blue it sits beside rather than being invisible.
 */
export function ledSwatchColor(color: LedColor): string {
  const lit = (channel: number) => byte(channel + color.white)
  return `rgb(${lit(color.red)} ${lit(color.green)} ${lit(color.blue)})`
}
