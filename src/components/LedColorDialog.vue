<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AppButton from '@/components/AppButton.vue'
import AppField from '@/components/AppField.vue'
import AppIcon, { type AppIconName } from '@/components/AppIcon.vue'
import type { LedChannel } from '@/stores/printerConfig'
import type { LedColor } from '@/stores/telemetry'
import { type Hsv, hsvToRgb, type Rgb, rgbToHsv } from '@/utils/color'

/**
 * An LED's colour — dialog-system.md's Shape 7 in its LED variant: a colour
 * wheel with brightness and white tracks under it, and the exact channel
 * values beside it. A drag is sent when it is released, a key press or typed
 * value at once, because the LED itself is the preview; there is nothing to
 * apply or cancel, so `[x]`, `Escape` and a click outside all just close it.
 */

const props = defineProps<{
  open: boolean
  /** The LED's own name, already made readable. */
  title: string
  icon?: AppIconName | undefined
  /** The channels the LED has; a part it lacks is not drawn. */
  channels: readonly LedChannel[]
  /** What the dialog opens on, each channel 0..1. */
  initialValue: LedColor
}>()

const emit = defineEmits<{ change: [value: LedColor]; close: [] }>()

const { t } = useI18n({ useScope: 'global' })
const dialog = ref<HTMLDialogElement | null>(null)
const wheel = ref<HTMLElement | null>(null)
const titleId = useId()

/**
 * The colour lives as HSV rather than RGB so dragging brightness to zero and
 * back returns to the same hue: black has no hue of its own to recover it from.
 */
const hsv = ref<Hsv>({ h: 0, s: 0, v: 1 })
const white = ref(0)

const hasColor = computed(() => props.channels.some((channel) => channel !== 'W'))
const hasWhite = computed(() => props.channels.includes('W'))
const rgb = computed<Rgb>(() => hsvToRgb(hsv.value))

function byte(value: number): number {
  return Math.round(Math.min(255, Math.max(0, value)))
}

function cssRgb({ r, g, b }: Rgb): string {
  return `rgb(${byte(r)} ${byte(g)} ${byte(b)})`
}

/** The colour at full brightness: where the brightness track ends. */
const fullColor = computed(() => cssRgb(hsvToRgb({ ...hsv.value, v: 1 })))

const wheelThumbStyle = computed(() => {
  const angle = (hsv.value.h * Math.PI) / 180
  return {
    left: `${50 + Math.sin(angle) * hsv.value.s * 50}%`,
    top: `${50 - Math.cos(angle) * hsv.value.s * 50}%`,
    '--picker-color': cssRgb(rgb.value),
  }
})

async function sync(isOpen: boolean): Promise<void> {
  const element = dialog.value
  if (!element) return
  if (isOpen && !element.open) {
    const { red, green, blue } = props.initialValue
    hsv.value = rgbToHsv({ r: red * 255, g: green * 255, b: blue * 255 })
    white.value = props.initialValue.white
    element.showModal()
    await nextTick()
    wheel.value?.focus()
  }
  if (!isOpen && element.open) element.close()
}

onMounted(() => void sync(props.open))
watch(() => props.open, sync, { flush: 'post' })

onBeforeUnmount(() => {
  if (dialog.value?.open) dialog.value.close()
})

/**
 * The header and the body tile the dialog's box edge to edge, so a click's
 * target is the `<dialog>` itself only on the backdrop — `ImageLightbox`'s trick.
 */
function onDialogClick(event: MouseEvent): void {
  if (event.target === dialog.value) emit('close')
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function emitChange(): void {
  const { r, g, b } = rgb.value
  emit('change', {
    red: byte(r) / 255,
    green: byte(g) / 255,
    blue: byte(b) / 255,
    white: hasWhite.value ? clamp(white.value) : 0,
  })
}

/**
 * While a pointer is held on the wheel or a track, values only move the thumb
 * and the fields; the LED is sent the colour once, on release. A drag would
 * otherwise send a command per pointer event for a light nobody is looking at
 * until they let go.
 */
let dragging = false

function setHsv(next: Hsv): void {
  hsv.value = next
  if (!dragging) emitChange()
}

function setWhite(next: number): void {
  white.value = clamp(next)
  if (!dragging) emitChange()
}

/**
 * Hue is the angle clockwise from the top, where the wheel's gradient starts;
 * saturation is the distance from the centre, as a fraction of the radius.
 */
function pickWheel(event: PointerEvent): void {
  if (!wheel.value) return
  const rect = wheel.value.getBoundingClientRect()
  const dx = event.clientX - (rect.left + rect.width / 2)
  const dy = event.clientY - (rect.top + rect.height / 2)
  const angle = (Math.atan2(dx, -dy) * 180) / Math.PI
  setHsv({
    ...hsv.value,
    h: (angle + 360) % 360,
    s: clamp(Math.hypot(dx, dy) / (rect.width / 2)),
  })
}

/** Where a pointer sits across a track, as a fraction of its width. */
function trackFraction(event: PointerEvent): number {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  return clamp((event.clientX - rect.left) / rect.width)
}

function pickBrightness(event: PointerEvent): void {
  setHsv({ ...hsv.value, v: trackFraction(event) })
}

function pickWhite(event: PointerEvent): void {
  setWhite(trackFraction(event))
}

/** Capturing the pointer lets a drag continue past the surface's edge, and still end there. */
function startDrag(event: PointerEvent, pick: (event: PointerEvent) => void): void {
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  dragging = true
  pick(event)
}

function continueDrag(event: PointerEvent, pick: (event: PointerEvent) => void): void {
  if (dragging && (event.buttons & 1) === 1) pick(event)
}

function endDrag(): void {
  if (!dragging) return
  dragging = false
  emitChange()
}

/** Left and right turn the hue in 2° steps, up and down move saturation 2%; with Shift, 15° and 10%. */
function nudgeWheel(event: KeyboardEvent): void {
  const hueStep = event.shiftKey ? 15 : 2
  const saturationStep = event.shiftKey ? 0.1 : 0.02
  const { h, s } = hsv.value
  const next: Record<string, Partial<Hsv>> = {
    ArrowLeft: { h: (((h - hueStep) % 360) + 360) % 360 },
    ArrowRight: { h: (h + hueStep) % 360 },
    ArrowUp: { s: clamp(s + saturationStep) },
    ArrowDown: { s: clamp(s - saturationStep) },
  }
  const change = next[event.key]
  if (!change) return
  event.preventDefault()
  setHsv({ ...hsv.value, ...change })
}

/** Arrow keys move a track 1%; with Shift, 10%. Home and End go to its ends. */
function trackKey(event: KeyboardEvent, value: number, set: (next: number) => void): void {
  const step = event.shiftKey ? 0.1 : 0.01
  const targets: Record<string, number> = {
    ArrowLeft: value - step,
    ArrowDown: value - step,
    ArrowRight: value + step,
    ArrowUp: value + step,
    Home: 0,
    End: 1,
  }
  const target = targets[event.key]
  if (target === undefined) return
  event.preventDefault()
  set(clamp(target))
}

/** A typed channel replaces the colour, keeping the hue it had where the new one has none. */
function setChannel(channel: keyof Rgb, value: number | null): void {
  if (value === null || !Number.isFinite(value)) return
  const next = rgbToHsv({ ...rgb.value, [channel]: byte(value) })
  setHsv({
    h: next.s === 0 || next.v === 0 ? hsv.value.h : next.h,
    s: next.v === 0 ? hsv.value.s : next.s,
    v: next.v,
  })
}

function setWhiteByte(value: number | null): void {
  if (value === null || !Number.isFinite(value)) return
  setWhite(byte(value) / 255)
}

const colorFields = computed(() =>
  (
    [
      ['R', 'r', t('ledColorDialog.red')],
      ['G', 'g', t('ledColorDialog.green')],
      ['B', 'b', t('ledColorDialog.blue')],
    ] as const
  ).filter(([channel]) => props.channels.includes(channel)),
)
</script>

<template>
  <dialog
    ref="dialog"
    class="led-color-dialog"
    :aria-labelledby="titleId"
    @cancel.prevent="emit('close')"
    @click="onDialogClick"
  >
    <header class="led-color-dialog__header">
      <AppIcon v-if="icon" :name="icon" class="size-5" aria-hidden="true" />
      <h2 :id="titleId" class="led-color-dialog__title truncate">{{ title }}</h2>
      <AppButton
        icon-only
        icon="close"
        :aria-label="t('ledColorDialog.close')"
        @click="emit('close')"
      />
    </header>

    <div class="led-color-dialog__body">
      <div class="led-color-dialog__picker">
        <div
          v-if="hasColor"
          ref="wheel"
          class="led-color-dialog__wheel"
          :style="{ '--wheel-dim': 1 - hsv.v }"
          role="group"
          tabindex="0"
          :aria-label="t('ledColorDialog.wheel')"
          @pointerdown="startDrag($event, pickWheel)"
          @pointermove="continueDrag($event, pickWheel)"
          @pointerup="endDrag"
          @pointercancel="endDrag"
          @keydown="nudgeWheel"
        >
          <span class="color-picker-dialog__thumb" :style="wheelThumbStyle" aria-hidden="true" />
        </div>
        <div
          v-if="hasColor"
          class="led-color-dialog__track led-color-dialog__track--brightness"
          :style="{ '--track-end': fullColor }"
          role="slider"
          tabindex="0"
          :aria-label="t('ledColorDialog.brightness')"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="Math.round(hsv.v * 100)"
          @pointerdown="startDrag($event, pickBrightness)"
          @pointermove="continueDrag($event, pickBrightness)"
          @pointerup="endDrag"
          @pointercancel="endDrag"
          @keydown="trackKey($event, hsv.v, (v) => setHsv({ ...hsv, v }))"
        >
          <span
            class="color-picker-dialog__thumb"
            :style="{ left: `${hsv.v * 100}%`, '--picker-color': cssRgb(rgb) }"
            aria-hidden="true"
          />
        </div>
        <div
          v-if="hasWhite"
          class="led-color-dialog__track led-color-dialog__track--white"
          role="slider"
          tabindex="0"
          :aria-label="t('ledColorDialog.white')"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="Math.round(white * 100)"
          @pointerdown="startDrag($event, pickWhite)"
          @pointermove="continueDrag($event, pickWhite)"
          @pointerup="endDrag"
          @pointercancel="endDrag"
          @keydown="trackKey($event, white, setWhite)"
        >
          <span
            class="color-picker-dialog__thumb"
            :style="{ left: `${white * 100}%` }"
            aria-hidden="true"
          />
        </div>
      </div>

      <div class="led-color-dialog__fields">
        <AppField
          v-for="[channel, key, label] in colorFields"
          :key="channel"
          :model-value="byte(rgb[key])"
          :label="label"
          :min="0"
          :max="255"
          :step="1"
          steppers
          @commit="(value) => setChannel(key, value)"
        />
        <AppField
          v-if="hasWhite"
          :model-value="byte(white * 255)"
          :label="t('ledColorDialog.white')"
          :min="0"
          :max="255"
          :step="1"
          steppers
          @commit="setWhiteByte"
        />
      </div>
    </div>
  </dialog>
</template>
