<script setup lang="ts">
/**
 * The camera's own hardware controls, read from and written to the camera
 * through Outpost (ADR 0013). Rendered by `CameraEditor` under the preview, so
 * the picture shows each change as it is made.
 *
 * Nothing here is part of the editor's form. A change goes to the camera at
 * once and the value shown is always the camera's read-back; Save and Cancel
 * never touch the hardware. Only the device link is form state: it is the
 * webcam's `extra_data.alabasterOutpostDevice`, chosen by the owner and saved
 * with the camera, never inferred from the stream URL — and so is the list of
 * controls the owner hid, `extra_data.alabasterHiddenControls`. Hiding a
 * control only moves it into the Hidden controls list; it is never written.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AppButton from '@/components/AppButton.vue'
import AppIcon from '@/components/AppIcon.vue'
import AppSelect, { type AppSelectOption } from '@/components/AppSelect.vue'
import AppSlider from '@/components/AppSlider.vue'
import AvailabilityRegion from '@/components/AvailabilityRegion.vue'
import DisclosureReveal from '@/components/DisclosureReveal.vue'
import {
  controlLabelKey,
  displayScale,
  driverControlLabel,
  groupControls,
  inactiveReason,
  manualCounterpart,
  menuEntryKey,
} from '@/features/camera/hardware'
import type { OutpostControl, OutpostDevice } from '@/services/outpost/protocol'
import { useCameraControlsStore } from '@/stores/cameraControls'
import { useOutpostStore } from '@/stores/outpost'

/** The linked Outpost device ID, or null when the camera is not linked. */
const link = defineModel<string | null>('device', { required: true })
/** Kernel names of the controls the owner hid for this camera. */
const hidden = defineModel<string[]>('hidden', { default: () => [] })

const { t } = useI18n({ useScope: 'global' })
const outpost = useOutpostStore()
const cameraControls = useCameraControlsStore()

const missing = computed(
  () =>
    link.value !== null &&
    cameraControls.devicesLoaded &&
    cameraControls.deviceById(link.value) === null,
)

watch(
  () => (outpost.present && link.value !== null && !missing.value ? link.value : null),
  (device, _previous, onCleanup) => {
    if (device !== null) onCleanup(cameraControls.watchDevice(device))
  },
  { immediate: true },
)

/** An ID without its kind prefix, for a linked device that is not plugged in. */
function shortId(id: string): string {
  return id.replace(/^(by-id|by-path|node):/, '')
}

function deviceLabel(device: OutpostDevice, all: readonly OutpostDevice[]): string {
  const sameName = all.filter((other) => other.name === device.name).length > 1
  return sameName ? `${device.name} (${device.bus_info})` : device.name
}

const deviceOptions = computed<AppSelectOption[]>(() => {
  const devices = cameraControls.devices
  const options: AppSelectOption[] = [{ value: '', label: t('cameras.hardware.notLinked') }]
  for (const device of devices) {
    options.push({ value: device.id, label: deviceLabel(device, devices) })
  }
  if (link.value !== null && !devices.some((device) => device.id === link.value)) {
    options.push({ value: link.value, label: shortId(link.value) })
  }
  return options
})

function changeDevice(value: string): void {
  link.value = value === '' ? null : value
}

const entry = computed(() => (link.value === null ? null : cameraControls.controls[link.value]))
const allControls = computed(() => entry.value?.payload?.controls ?? [])
const allGroups = computed(() => (missing.value ? [] : groupControls(allControls.value)))
const groups = computed(() =>
  allGroups.value.flatMap((group) => {
    const controls = group.controls.filter((control) => !hidden.value.includes(control.name))
    return controls.length === 0 ? [] : [{ ...group, controls }]
  }),
)
/** Only names this camera reports: a name kept from another device lists nothing. */
const hiddenControls = computed(() =>
  allGroups.value.flatMap((group) =>
    group.controls.filter((control) => hidden.value.includes(control.name)),
  ),
)
const hiddenOpen = ref(false)

watch(
  () => hiddenControls.value.length,
  (count) => {
    if (count === 0) hiddenOpen.value = false
  },
)

function hide(control: OutpostControl): void {
  if (!hidden.value.includes(control.name)) hidden.value = [...hidden.value, control.name]
}

function show(control: OutpostControl): void {
  hidden.value = hidden.value.filter((name) => name !== control.name)
}

/** Which line the Hide button is centred on; see `.camera-hardware__item`. */
function itemKind(control: OutpostControl): 'slider' | 'bool' | 'menu' {
  if (control.type === 'int') return 'slider'
  return control.type === 'bool' ? 'bool' : 'menu'
}
const readFailed = computed(
  () => !missing.value && entry.value?.stale === true && entry.value.payload === null,
)

function labelFor(control: OutpostControl): string {
  const key = controlLabelKey(control.name)
  return key === null ? driverControlLabel(control.name) : t(key)
}

function unitFor(control: OutpostControl): string {
  const key = displayScale(control.name).unit
  return key === null ? '' : t(key)
}

function writeFor(control: OutpostControl) {
  return link.value === null ? null : cameraControls.writeFor(link.value, control.name)
}

/**
 * The raw value to show: a write still on its way wins over the last read,
 * so a dragged slider does not snap back to a poll that raced it.
 */
function rawValue(control: OutpostControl): number {
  const write = writeFor(control)
  if (write?.status === 'pending') return write.value
  return typeof control.value === 'number' ? control.value : 0
}

function scaled(control: OutpostControl, raw: number | string | null, fallback = 0): number {
  return typeof raw === 'number' ? raw / displayScale(control.name).factor : fallback
}

function sliderStep(control: OutpostControl): number {
  const step = typeof control.step === 'number' && control.step > 0 ? control.step : 1
  return step / displayScale(control.name).factor
}

function trackMax(control: OutpostControl): number {
  const min = scaled(control, control.minimum)
  const max = scaled(control, control.maximum)
  const cap = displayScale(control.name).trackMax
  return cap === null ? max : Math.min(max, Math.max(min, cap))
}

function formatValue(control: OutpostControl, raw: number): string {
  const decimals = (String(sliderStep(control)).split('.')[1] ?? '').length
  const unit = unitFor(control)
  const number = (raw / displayScale(control.name).factor).toFixed(decimals)
  return unit === '' ? number : `${number} ${unit}`
}

function menuLabel(control: OutpostControl, value: number): string {
  const key = menuEntryKey(control.name, value)
  if (key !== null) return t(key)
  return control.menu?.find((item) => item.value === value)?.label ?? String(value)
}

function menuOptions(control: OutpostControl): AppSelectOption[] {
  return (control.menu ?? []).map((item) => ({
    value: String(item.value),
    label: menuLabel(control, item.value),
  }))
}

function write(control: OutpostControl, raw: number): void {
  if (link.value === null) return
  const manual = manualCounterpart(control.name, raw, allControls.value)
  if (manual === null || typeof manual.value !== 'number') {
    cameraControls.setControl(link.value, control.name, raw)
    return
  }
  cameraControls.setControl(link.value, control.name, raw, {
    control: manual.name,
    value: rawValue(manual),
  })
}

function commitSlider(control: OutpostControl, value: number): void {
  write(control, Math.round(value * displayScale(control.name).factor))
}

function note(control: OutpostControl): string | null {
  if (control.blocked === 'busy') return t('cameras.hardware.busy')
  if (control.blocked !== 'inactive') return null
  const reason = inactiveReason(control, allControls.value)
  switch (reason.kind) {
    case 'exposureMode': {
      const mode = allControls.value.find(
        (item) => item.name === 'auto_exposure' || item.name === 'exposure_auto',
      )
      return t('cameras.hardware.inactive.exposureMode', {
        mode: mode ? menuLabel(mode, reason.mode) : String(reason.mode),
      })
    }
    case 'autofocus':
      return t('cameras.hardware.inactive.autofocus')
    case 'autoWhiteBalance':
      return t('cameras.hardware.inactive.autoWhiteBalance')
    case 'mode':
      return t('cameras.hardware.inactive.mode')
  }
  return null
}

function clampedNote(control: OutpostControl): string | null {
  const write = writeFor(control)
  if (write?.status !== 'clamped' || write.observed === null) return null
  return t('cameras.hardware.clamped', {
    requested: formatValue(control, write.value),
    kept: formatValue(control, write.observed),
  })
}

/** What a hidden control is set to, so a setting still in force stays in sight. */
function currentValue(control: OutpostControl): string {
  const raw = rawValue(control)
  if (control.type === 'bool') return raw !== 0 ? t('cameras.on') : t('cameras.off')
  if (control.type === 'int') return formatValue(control, raw)
  return menuLabel(control, raw)
}

function writeError(control: OutpostControl): string | null {
  const write = writeFor(control)
  if (write?.status === 'unknown') return t('cameras.hardware.noReply')
  if (write?.status !== 'failed') return null
  return control.type === 'int'
    ? t('cameras.hardware.refused', { value: formatValue(control, write.value) })
    : t('cameras.hardware.refusedChange')
}
</script>

<template>
  <div class="camera-hardware">
    <p class="text-group-title">{{ t('cameras.hardware.title') }}</p>
    <p class="module-settings__hint">{{ t('cameras.hardware.hint') }}</p>

    <AvailabilityRegion requires="moonraker" disable-interaction>
      <div class="mt-4">
        <span class="block text-field-label text-muted">{{ t('cameras.hardware.device') }}</span>
        <AppSelect
          class="mt-2"
          :model-value="link ?? ''"
          :options="deviceOptions"
          :label="t('cameras.hardware.device')"
          @update:model-value="changeDevice"
        />
      </div>

      <p v-if="missing" class="camera-hardware__missing" role="status">
        <AppIcon name="warning" class="size-4 shrink-0" aria-hidden="true" />
        {{ t('cameras.hardware.missing') }}
      </p>
      <p v-else-if="readFailed" class="camera-hardware__missing" role="status">
        <AppIcon name="warning" class="size-4 shrink-0" aria-hidden="true" />
        {{ t('cameras.hardware.readFailed') }}
      </p>

      <div v-for="group in groups" :key="group.key" class="camera-hardware__group">
        <p class="text-row-name">{{ t(`cameras.hardware.groups.${group.key}`) }}</p>
        <div
          v-for="control in group.controls"
          :key="control.name"
          class="camera-hardware__item"
          :class="`camera-hardware__item--${itemKind(control)}`"
        >
          <div>
            <AppSlider
              v-if="control.type === 'int'"
              :model-value="scaled(control, rawValue(control))"
              :label="labelFor(control)"
              :unit="unitFor(control)"
              :min="scaled(control, control.minimum)"
              :max="scaled(control, control.maximum)"
              :step="sliderStep(control)"
              :track-max="trackMax(control)"
              :can-reset="typeof control.default === 'number'"
              :reset-value="scaled(control, control.default)"
              :disabled="!control.editable"
              entry
              commit-on-drag
              @commit="(value) => commitSlider(control, value)"
            />
            <label v-else-if="control.type === 'bool'" class="check-row">
              <input
                type="checkbox"
                :checked="rawValue(control) !== 0"
                :disabled="!control.editable"
                @change="write(control, ($event.target as HTMLInputElement).checked ? 1 : 0)"
              />
              <span>{{ labelFor(control) }}</span>
            </label>
            <template v-else>
              <span class="block text-field-label text-muted">{{ labelFor(control) }}</span>
              <AppSelect
                class="mt-2"
                :model-value="String(rawValue(control))"
                :options="menuOptions(control)"
                :label="labelFor(control)"
                :disabled="!control.editable"
                @update:model-value="(value) => write(control, Number(value))"
              />
            </template>
            <p v-if="note(control)" class="camera-hardware__note">{{ note(control) }}</p>
            <p v-if="clampedNote(control)" class="camera-hardware__note" role="status">
              {{ clampedNote(control) }}
            </p>
            <p v-if="writeError(control)" class="camera-editor__error" role="alert">
              {{ writeError(control) }}
            </p>
          </div>
          <AppButton
            variant="quiet"
            icon-only
            icon="hide"
            :aria-label="t('cameras.hardware.hide', { control: labelFor(control) })"
            :title="t('cameras.hardware.hide', { control: labelFor(control) })"
            @click="hide(control)"
          />
        </div>
      </div>

      <div v-if="hiddenControls.length > 0" class="camera-hardware__hidden">
        <AppButton
          variant="quiet"
          :icon="hiddenOpen ? 'collapse' : 'expand'"
          :label="t('cameras.hardware.hiddenControls', { count: hiddenControls.length })"
          :aria-expanded="hiddenOpen"
          aria-controls="camera-hardware-hidden"
          @click="hiddenOpen = !hiddenOpen"
        />
        <DisclosureReveal :open="hiddenOpen">
          <div id="camera-hardware-hidden">
            <p class="module-settings__hint">{{ t('cameras.hardware.hiddenHint') }}</p>
            <ul class="camera-hardware__hidden-list">
              <li
                v-for="control in hiddenControls"
                :key="control.name"
                class="camera-hardware__hidden-row"
              >
                <span class="camera-hardware__hidden-name">
                  {{ labelFor(control) }}
                  <span class="camera-hardware__hidden-value">{{ currentValue(control) }}</span>
                </span>
                <AppButton
                  variant="quiet"
                  :label="t('cameras.hardware.show')"
                  :aria-label="t('cameras.hardware.showControl', { control: labelFor(control) })"
                  @click="show(control)"
                />
              </li>
            </ul>
          </div>
        </DisclosureReveal>
      </div>
    </AvailabilityRegion>
  </div>
</template>
