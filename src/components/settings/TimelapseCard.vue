<script setup lang="ts">
/**
 * moonraker-timelapse's settings, on Settings because `navigation-plan.md`
 * keeps a destination's configuration off the destination itself. Like the
 * Cameras card, it edits the printer's own store, so every interface records
 * the same way, and each change is posted on its own as it is made.
 *
 * One row per setting, name leading and control trailing in one column.
 * Parking's settings hide while parking is off, the exception
 * `settings-surface.md` records; the retract rows below firmware retraction
 * stay visible and disabled, as its rule has it. A choice swaps its own fields
 * instead. A setting `moonraker.conf` holds is disabled with the reason: the
 * component would accept the write and quietly lose it at the next Moonraker
 * restart.
 *
 * Left out on purpose: the snapshot URL, rotation and flips, which come from
 * the camera's own settings on the Cameras card.
 */
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

import AppButton from '@/components/AppButton.vue'
import AppField from '@/components/AppField.vue'
import AppIcon from '@/components/AppIcon.vue'
import { useAvailabilityStore } from '@/stores/availability'
import { usePrinterStore } from '@/stores/printer'
import {
  parkCoordinatesFor,
  timelapseModes,
  timelapseParkPositions,
  useTimelapseRecordingStore,
  type TimelapseSettingKey,
  type TimelapseSettings,
} from '@/stores/timelapseRecording'
import { useWebcamsStore } from '@/stores/webcams'

type NumberSettingKey = {
  [Key in TimelapseSettingKey]: TimelapseSettings[Key] extends number ? Key : never
}[TimelapseSettingKey]
type BooleanSettingKey = {
  [Key in TimelapseSettingKey]: TimelapseSettings[Key] extends boolean ? Key : never
}[TimelapseSettingKey]
type TextSettingKey = 'pixelformat' | 'time_format_code' | 'extraoutputparams'

interface NumberRow {
  key: NumberSettingKey
  label: string
  unit: string
  step: number
  min?: number
  max?: number
  hint?: string
  nested?: 1 | 2
  /** Disabled by the switch above it, not because of the setting itself. */
  inactive?: boolean
}

interface TextRow {
  key: TextSettingKey
  label: string
  hint: string
  wide?: boolean
}

const { t } = useI18n({ useScope: 'global' })
const recording = useTimelapseRecordingStore()
const availability = useAvailabilityStore()
const printer = usePrinterStore()
const webcams = useWebcamsStore()

onMounted(() => recording.start())
onBeforeUnmount(() => recording.stop())

const settings = computed(() => recording.settings)

/** The component keeps these as integers; a fraction typed into one is rounded before it is sent. */
const integerKeys = new Set<NumberSettingKey>([
  'park_travel_speed',
  'park_retract_speed',
  'park_extrude_speed',
  'hyperlapse_cycle',
  'constant_rate_factor',
  'output_framerate',
  'targetlength',
  'variable_fps_min',
  'variable_fps_max',
  'duplicatelastframe',
])

function locked(key: TimelapseSettingKey): boolean {
  return recording.isBlocked(key)
}

function disabled(key: TimelapseSettingKey): boolean {
  return !availability.isMoonrakerConnected || locked(key)
}

/** Only the bounds a field has, since AppField treats a passed `undefined` as a value. */
function bounds(row: NumberRow): { step: number; min?: number; max?: number } {
  return {
    step: row.step,
    ...(row.min === undefined ? {} : { min: row.min }),
    ...(row.max === undefined ? {} : { max: row.max }),
  }
}

function leadClass(nested: 1 | 2 | undefined): string[] {
  if (nested === 1) return ['timelapse-settings__lead', 'timelapse-settings__lead--nested']
  if (nested === 2) return ['timelapse-settings__lead', 'timelapse-settings__lead--nested-2']
  return ['timelapse-settings__lead']
}

function commitNumber(key: NumberSettingKey, value: number | null): void {
  if (value === null || !Number.isFinite(value)) return
  void recording.setSetting(key, integerKeys.has(key) ? Math.round(value) : value)
}

function commitText(key: TextSettingKey, value: string | null): void {
  if (value === null) return
  void recording.setSetting(key, value.trim())
}

function toggle(key: BooleanSettingKey, event: Event): void {
  const input = event.target as HTMLInputElement
  void recording.setSetting(key, input.checked).then((ok) => {
    if (!ok) input.checked = recording.settings?.[key] ?? !input.checked
  })
}

function choose<Key extends 'mode' | 'parkpos' | 'camera' | 'variable_fps'>(
  key: Key,
  value: TimelapseSettings[Key],
): void {
  void recording.setSetting(key, value)
}

const units = computed(() => ({
  seconds: t('timelapseSettings.unit.seconds'),
  mm: t('timelapseSettings.unit.mm'),
  mmPerSecond: t('timelapseSettings.unit.mmPerSecond'),
  fps: t('timelapseSettings.unit.fps'),
  crf: t('timelapseSettings.unit.crf'),
  frames: t('timelapseSettings.unit.frames'),
}))

/**
 * Cameras offered by name, since the component looks them up by name and falls
 * back to the first one; posting the uid would silently record the first
 * camera. Only cameras it can take a still from. A name stored that no longer
 * matches one is kept as an option, so the select never claims another value.
 */
const cameraOptions = computed(() => {
  const names = webcams.enabledCameras
    .filter((camera) => camera.snapshotUrl !== '')
    .map((camera) => camera.name)
  const stored = settings.value?.camera ?? ''
  if (stored && !names.includes(stored)) names.push(stored)
  return names
})

const captureRows = computed<NumberRow[]>(() => [
  ...(settings.value?.mode === 'hyperlapse'
    ? [
        {
          key: 'hyperlapse_cycle' as const,
          label: t('timelapseSettings.interval'),
          hint: t('timelapseSettings.intervalHint'),
          unit: units.value.seconds,
          step: 1,
          min: 2,
        },
      ]
    : []),
  {
    key: 'stream_delay_compensation',
    label: t('timelapseSettings.cameraDelay'),
    unit: units.value.seconds,
    step: 0.05,
    min: 0,
  },
])

/** Firmware retraction is only usable where Klipper has `[firmware_retraction]`. */
const hasFirmwareRetraction = computed(() => printer.retraction.hasSettings)
const parking = computed(() => settings.value?.parkhead === true)
const usesFirmwareRetraction = computed(
  () => settings.value?.fw_retract === true && hasFirmwareRetraction.value,
)

const parkingRows = computed<NumberRow[]>(() => {
  const coordinates = settings.value ? parkCoordinatesFor[settings.value.parkpos] : []
  const coordinateRows: Record<'x' | 'y' | 'dz', NumberRow> = {
    x: {
      key: 'park_custom_pos_x',
      label: t('timelapseSettings.x'),
      unit: units.value.mm,
      step: 1,
      nested: 1,
    },
    y: {
      key: 'park_custom_pos_y',
      label: t('timelapseSettings.y'),
      unit: units.value.mm,
      step: 1,
      nested: 1,
    },
    dz: {
      key: 'park_custom_pos_dz',
      label: t('timelapseSettings.zLift'),
      unit: units.value.mm,
      step: 0.1,
      min: 0,
      nested: 1,
    },
  }
  return [
    ...coordinates.map((axis) => coordinateRows[axis]),
    {
      key: 'park_time',
      label: t('timelapseSettings.hold'),
      unit: units.value.seconds,
      step: 0.05,
      min: 0,
      nested: 1,
    },
    {
      key: 'park_travel_speed',
      label: t('timelapseSettings.travelSpeed'),
      unit: units.value.mmPerSecond,
      step: 1,
      min: 1,
      nested: 1,
    },
  ]
})

const retractRows = computed<NumberRow[]>(() => {
  const inactive = usesFirmwareRetraction.value
  return [
    {
      key: 'park_retract_distance',
      label: t('timelapseSettings.retract'),
      unit: units.value.mm,
      step: 0.1,
      min: 0,
      nested: 2,
      inactive,
    },
    {
      key: 'park_retract_speed',
      label: t('timelapseSettings.retractSpeed'),
      unit: units.value.mmPerSecond,
      step: 1,
      min: 1,
      nested: 2,
      inactive,
    },
    {
      key: 'park_extrude_distance',
      label: t('timelapseSettings.unretract'),
      unit: units.value.mm,
      step: 0.1,
      min: 0,
      nested: 2,
      inactive,
    },
    {
      key: 'park_extrude_speed',
      label: t('timelapseSettings.unretractSpeed'),
      unit: units.value.mmPerSecond,
      step: 1,
      min: 1,
      nested: 2,
      inactive,
    },
  ]
})

const videoRows = computed<NumberRow[]>(() => [
  ...(settings.value?.variable_fps
    ? [
        {
          key: 'targetlength' as const,
          label: t('timelapseSettings.length'),
          unit: units.value.seconds,
          step: 1,
          min: 1,
        },
        {
          key: 'variable_fps_min' as const,
          label: t('timelapseSettings.minFps'),
          unit: units.value.fps,
          step: 1,
          min: 1,
        },
        {
          key: 'variable_fps_max' as const,
          label: t('timelapseSettings.maxFps'),
          unit: units.value.fps,
          step: 1,
          min: 1,
        },
      ]
    : [
        {
          key: 'output_framerate' as const,
          label: t('timelapseSettings.framesPerSecond'),
          unit: units.value.fps,
          step: 1,
          min: 1,
        },
      ]),
  {
    key: 'constant_rate_factor',
    label: t('timelapseSettings.quality'),
    hint: t('timelapseSettings.qualityHint'),
    unit: units.value.crf,
    step: 1,
    min: 0,
    max: 51,
  },
  {
    key: 'duplicatelastframe',
    label: t('timelapseSettings.holdLast'),
    unit: units.value.frames,
    step: 1,
    min: 0,
  },
])

const videoSwitches: readonly { key: BooleanSettingKey; labelKey: string }[] = [
  { key: 'autorender', labelKey: 'timelapseSettings.autorender' },
  { key: 'previewimage', labelKey: 'timelapseSettings.previewImage' },
  { key: 'saveframes', labelKey: 'timelapseSettings.saveFrames' },
]

/**
 * The time format is offered with what it costs: the Videos list reads the
 * print and date out of a name in the component's default format, and dates
 * any other by when the file was written.
 */
const encodingRows = computed<TextRow[]>(() => [
  {
    key: 'pixelformat',
    label: t('timelapseSettings.pixelFormat'),
    hint: t('timelapseSettings.pixelFormatHint'),
  },
  {
    key: 'time_format_code',
    label: t('timelapseSettings.timeFormat'),
    hint: t('timelapseSettings.timeFormatHint'),
  },
  {
    key: 'extraoutputparams',
    label: t('timelapseSettings.extraParams'),
    hint: t('timelapseSettings.extraParamsHint'),
    wide: true,
  },
])
</script>

<template>
  <section class="page-card timelapse-settings">
    <p class="text-eyebrow text-data-blue">{{ t('timelapseSettings.eyebrow') }}</p>
    <h2 class="mt-2 text-section-title">{{ t('timelapseSettings.title') }}</h2>
    <p class="mt-2 max-w-2xl text-sm leading-6 text-muted">
      {{ t('timelapseSettings.description') }}
    </p>

    <div v-if="!settings && recording.loadFailed" class="mt-7">
      <p class="text-sm text-muted" role="status">{{ t('timelapseSettings.failed') }}</p>
      <AppButton
        class="mt-3"
        size="sm"
        :label="t('timelapseSettings.retry')"
        :disabled="!availability.isMoonrakerConnected"
        @click="recording.refresh()"
      />
    </div>

    <div v-if="settings" class="timelapse-settings__rows mt-5">
      <div class="settings-row">
        <div class="timelapse-settings__lead">
          <label class="check-row">
            <input
              type="checkbox"
              :checked="settings.enabled"
              :disabled="disabled('enabled')"
              @change="toggle('enabled', $event)"
            />
            <span>{{ t('timelapseSettings.recordPrints') }}</span>
          </label>
          <p v-if="locked('enabled')" class="timelapse-settings__locked">
            <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
            {{ t('timelapseSettings.locked') }}
          </p>
        </div>
      </div>

      <div class="timelapse-settings__group">
        <p class="text-group-title">{{ t('timelapseSettings.capture') }}</p>
        <div class="settings-row">
          <div class="timelapse-settings__lead">
            <span class="settings-row__label">{{ t('timelapseSettings.camera') }}</span>
            <p v-if="locked('camera')" class="timelapse-settings__locked">
              <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
              {{ t('timelapseSettings.locked') }}
            </p>
            <p v-else class="settings-row__hint">{{ t('timelapseSettings.cameraHint') }}</p>
          </div>
          <select
            class="field field--sm timelapse-settings__control timelapse-settings__control--wide"
            :aria-label="t('timelapseSettings.camera')"
            :value="settings.camera"
            :disabled="disabled('camera')"
            @change="choose('camera', ($event.target as HTMLSelectElement).value)"
          >
            <option value="">{{ t('timelapseSettings.firstCamera') }}</option>
            <option v-for="name in cameraOptions" :key="name" :value="name">{{ name }}</option>
          </select>
        </div>

        <div class="settings-row">
          <div class="timelapse-settings__lead">
            <span class="settings-row__label">{{ t('timelapseSettings.takeFrame') }}</span>
            <p v-if="locked('mode')" class="timelapse-settings__locked">
              <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
              {{ t('timelapseSettings.locked') }}
            </p>
            <p v-else class="settings-row__hint">
              {{ t(`timelapseSettings.modeDetail.${settings.mode}`) }}
            </p>
          </div>
          <div class="segmented" role="group" :aria-label="t('timelapseSettings.takeFrame')">
            <AppButton
              v-for="mode in timelapseModes"
              :key="mode"
              size="sm"
              :label="t(`timelapseSettings.mode.${mode}`)"
              :aria-pressed="settings.mode === mode"
              :disabled="disabled('mode')"
              @click="choose('mode', mode)"
            />
          </div>
        </div>

        <div v-for="row in captureRows" :key="row.key" class="settings-row">
          <div :class="leadClass(row.nested)">
            <span class="settings-row__label">{{ row.label }}</span>
            <p v-if="locked(row.key)" class="timelapse-settings__locked">
              <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
              {{ t('timelapseSettings.locked') }}
            </p>
            <p v-else-if="row.hint" class="settings-row__hint">{{ row.hint }}</p>
          </div>
          <AppField
            class="timelapse-settings__control"
            label-pos="none"
            size="sm"
            :label="row.label"
            :model-value="settings[row.key]"
            :unit="row.unit"
            v-bind="bounds(row)"
            :disabled="disabled(row.key)"
            @commit="commitNumber(row.key, $event)"
          />
        </div>
      </div>

      <div class="timelapse-settings__group">
        <p class="text-group-title">{{ t('timelapseSettings.parking') }}</p>
        <div class="settings-row">
          <div class="timelapse-settings__lead">
            <label class="check-row">
              <input
                type="checkbox"
                :checked="settings.parkhead"
                :disabled="disabled('parkhead')"
                @change="toggle('parkhead', $event)"
              />
              <span>{{ t('timelapseSettings.parkhead') }}</span>
            </label>
            <p v-if="locked('parkhead')" class="timelapse-settings__locked">
              <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
              {{ t('timelapseSettings.locked') }}
            </p>
            <p v-else class="settings-row__hint">{{ t('timelapseSettings.parkheadHint') }}</p>
          </div>
        </div>

        <template v-if="parking">
          <div class="settings-row">
            <div :class="leadClass(1)">
              <span class="settings-row__label">{{ t('timelapseSettings.position') }}</span>
              <p v-if="locked('parkpos')" class="timelapse-settings__locked">
                <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
                {{ t('timelapseSettings.locked') }}
              </p>
            </div>
            <select
              class="field field--sm timelapse-settings__control timelapse-settings__control--wide"
              :aria-label="t('timelapseSettings.position')"
              :value="settings.parkpos"
              :disabled="disabled('parkpos')"
              @change="
                choose(
                  'parkpos',
                  ($event.target as HTMLSelectElement).value as TimelapseSettings['parkpos'],
                )
              "
            >
              <option v-for="position in timelapseParkPositions" :key="position" :value="position">
                {{ t(`timelapseSettings.positions.${position}`) }}
              </option>
            </select>
          </div>

          <div v-for="row in parkingRows" :key="row.key" class="settings-row">
            <div :class="leadClass(row.nested)">
              <span class="settings-row__label">{{ row.label }}</span>
              <p v-if="locked(row.key)" class="timelapse-settings__locked">
                <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
                {{ t('timelapseSettings.locked') }}
              </p>
            </div>
            <AppField
              class="timelapse-settings__control"
              label-pos="none"
              size="sm"
              :label="row.label"
              :model-value="settings[row.key]"
              :unit="row.unit"
              v-bind="bounds(row)"
              :disabled="disabled(row.key) || row.inactive === true"
              @commit="commitNumber(row.key, $event)"
            />
          </div>

          <div class="settings-row">
            <div :class="leadClass(1)">
              <label class="check-row">
                <input
                  type="checkbox"
                  :checked="usesFirmwareRetraction"
                  :disabled="disabled('fw_retract') || !hasFirmwareRetraction"
                  @change="toggle('fw_retract', $event)"
                />
                <span>{{ t('timelapseSettings.fwRetract') }}</span>
              </label>
              <p v-if="!hasFirmwareRetraction" class="settings-row__hint">
                {{ t('timelapseSettings.fwRetractUnavailable') }}
              </p>
              <p v-else-if="locked('fw_retract')" class="timelapse-settings__locked">
                <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
                {{ t('timelapseSettings.locked') }}
              </p>
            </div>
          </div>

          <div v-for="row in retractRows" :key="row.key" class="settings-row">
            <div :class="leadClass(row.nested)">
              <span class="settings-row__label">{{ row.label }}</span>
              <p v-if="locked(row.key)" class="timelapse-settings__locked">
                <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
                {{ t('timelapseSettings.locked') }}
              </p>
            </div>
            <AppField
              class="timelapse-settings__control"
              label-pos="none"
              size="sm"
              :label="row.label"
              :model-value="settings[row.key]"
              :unit="row.unit"
              v-bind="bounds(row)"
              :disabled="disabled(row.key) || row.inactive === true"
              @commit="commitNumber(row.key, $event)"
            />
          </div>
        </template>
      </div>

      <div class="timelapse-settings__group">
        <p class="text-group-title">{{ t('timelapseSettings.video') }}</p>
        <div class="settings-row">
          <div class="timelapse-settings__lead">
            <span class="settings-row__label">{{ t('timelapseSettings.frameRate') }}</span>
            <p v-if="locked('variable_fps')" class="timelapse-settings__locked">
              <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
              {{ t('timelapseSettings.locked') }}
            </p>
          </div>
          <div class="segmented" role="group" :aria-label="t('timelapseSettings.frameRate')">
            <AppButton
              size="sm"
              :label="t('timelapseSettings.fixedRate')"
              :aria-pressed="!settings.variable_fps"
              :disabled="disabled('variable_fps')"
              @click="choose('variable_fps', false)"
            />
            <AppButton
              size="sm"
              :label="t('timelapseSettings.fitLength')"
              :aria-pressed="settings.variable_fps"
              :disabled="disabled('variable_fps')"
              @click="choose('variable_fps', true)"
            />
          </div>
        </div>

        <div v-for="row in videoRows" :key="row.key" class="settings-row">
          <div :class="leadClass(row.nested)">
            <span class="settings-row__label">{{ row.label }}</span>
            <p v-if="locked(row.key)" class="timelapse-settings__locked">
              <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
              {{ t('timelapseSettings.locked') }}
            </p>
            <p v-else-if="row.hint" class="settings-row__hint">{{ row.hint }}</p>
          </div>
          <AppField
            class="timelapse-settings__control"
            label-pos="none"
            size="sm"
            :label="row.label"
            :model-value="settings[row.key]"
            :unit="row.unit"
            v-bind="bounds(row)"
            :disabled="disabled(row.key)"
            @commit="commitNumber(row.key, $event)"
          />
        </div>

        <div v-for="option in videoSwitches" :key="option.key" class="settings-row">
          <div class="timelapse-settings__lead">
            <label class="check-row">
              <input
                type="checkbox"
                :checked="settings[option.key]"
                :disabled="disabled(option.key)"
                @change="toggle(option.key, $event)"
              />
              <span>{{ t(option.labelKey) }}</span>
            </label>
            <p v-if="locked(option.key)" class="timelapse-settings__locked">
              <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
              {{ t('timelapseSettings.locked') }}
            </p>
          </div>
        </div>
      </div>

      <div class="timelapse-settings__group">
        <p class="text-group-title">{{ t('timelapseSettings.encoding') }}</p>
        <div v-for="row in encodingRows" :key="row.key" class="settings-row">
          <div class="timelapse-settings__lead">
            <span class="settings-row__label">{{ row.label }}</span>
            <p v-if="locked(row.key)" class="timelapse-settings__locked">
              <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
              {{ t('timelapseSettings.locked') }}
            </p>
            <p v-else class="settings-row__hint">{{ row.hint }}</p>
          </div>
          <AppField
            class="timelapse-settings__control"
            :class="{ 'timelapse-settings__control--wide': row.wide }"
            type="text"
            label-pos="none"
            size="sm"
            :label="row.label"
            :model-value="settings[row.key]"
            :disabled="disabled(row.key)"
            @commit="commitText(row.key, $event)"
          />
        </div>
      </div>

      <div class="timelapse-settings__group">
        <p class="text-group-title">{{ t('timelapseSettings.console') }}</p>
        <div class="settings-row">
          <div class="timelapse-settings__lead">
            <label class="check-row">
              <input
                type="checkbox"
                :checked="settings.gcode_verbose"
                :disabled="disabled('gcode_verbose')"
                @change="toggle('gcode_verbose', $event)"
              />
              <span>{{ t('timelapseSettings.verbose') }}</span>
            </label>
            <p v-if="locked('gcode_verbose')" class="timelapse-settings__locked">
              <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
              {{ t('timelapseSettings.locked') }}
            </p>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
