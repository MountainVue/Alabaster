<script setup lang="ts">
/**
 * The video being made, above the videos already made on the Timelapse page:
 * the last captured frame, how many there are and how long the video will
 * run, the two switches people change per print, and Render. Everything else
 * about recording is the Timelapse card on Settings.
 *
 * Every control here is a Moonraker call, so the panel needs nothing from
 * Klipper beyond the last-known print state and macro list it reads to say
 * what is happening.
 */
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'

import AppButton from '@/components/AppButton.vue'
import AppIcon from '@/components/AppIcon.vue'
import AppProgressBar from '@/components/AppProgressBar.vue'
import { useSettingsCategory } from '@/composables/useSettingsCategory'
import { createTimeFormatter } from '@/i18n/formats'
import { gcodeDisplayName } from '@/services/moonraker/files'
import { useAvailabilityStore } from '@/stores/availability'
import { useMacrosStore } from '@/stores/macros'
import { usePrinterStore } from '@/stores/printer'
import { missingFramesLayer, useTimelapseRecordingStore } from '@/stores/timelapseRecording'

const { locale, t } = useI18n({ useScope: 'global' })
const recording = useTimelapseRecordingStore()
const printer = usePrinterStore()
const macros = useMacrosStore()
const availability = useAvailabilityStore()
const { setActiveCategory } = useSettingsCategory()

onMounted(() => recording.start())
onBeforeUnmount(() => recording.stop())

const timeFormatter = computed(() => createTimeFormatter(locale.value))
const oneDecimal = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }))
const wholeNumber = computed(() => new Intl.NumberFormat(locale.value))

const settings = computed(() => recording.settings)
const printName = computed(() =>
  printer.printStats.filename ? gcodeDisplayName(printer.printStats.filename) : '',
)

/** The component is installed and the macro file it needs is confirmed absent. */
const macrosMissing = computed(
  () => macros.hasDiscovered && !macros.hasMacro('TIMELAPSE_TAKE_FRAME'),
)

/**
 * Every-layer mode depends on the slicer calling the frame macro, and nothing
 * else says when it does not. Silent where the slicer reports no layers.
 */
const framesMissing = computed(
  () =>
    settings.value?.enabled === true &&
    settings.value.mode === 'layermacro' &&
    printer.hasActivePrint &&
    recording.frameCount === 0 &&
    (printer.printStats.currentLayer ?? 0) >= missingFramesLayer,
)

const warning = computed(() => {
  if (macrosMissing.value) return t('timelapse.recording.missingMacros')
  if (framesMissing.value) {
    return t('timelapse.recording.missingFrames', { layers: missingFramesLayer })
  }
  return null
})

const summary = computed(() => {
  const current = settings.value
  if (!current) return ''
  const render = recording.render
  if (render) {
    const frames = render.frames ?? recording.frameCount
    const fps = recording.estimate?.fps
    return frames > 0 && fps
      ? t('timelapse.recording.rendering', {
          count: wholeNumber.value.format(frames),
          fps: oneDecimal.value.format(fps),
        })
      : t('timelapse.recording.renderingUnknown')
  }
  if (!current.enabled) return t('timelapse.recording.off')
  if (printer.hasActivePrint) {
    const what = t(
      current.mode === 'hyperlapse'
        ? 'timelapse.recording.recordingTimer'
        : 'timelapse.recording.recordingLayers',
      { name: printName.value },
    )
    const after = t(
      current.autorender ? 'timelapse.recording.rendersAtEnd' : 'timelapse.recording.renderAtEnd',
    )
    return `${what} ${after}`
  }
  if (recording.frameCount > 0) {
    const count = wholeNumber.value.format(recording.frameCount)
    return printName.value
      ? t('timelapse.recording.frames', { count, name: printName.value })
      : t('timelapse.recording.framesNoName', { count })
  }
  return t('timelapse.recording.noFrames')
})

const modeLabel = computed(() =>
  t(
    settings.value?.mode === 'hyperlapse'
      ? 'timelapse.recording.onTimer'
      : 'timelapse.recording.everyLayer',
  ),
)

const fpsDetail = computed(() => {
  const fps = recording.estimate?.fps ?? settings.value?.output_framerate ?? 0
  return t('timelapse.recording.fps', { fps: oneDecimal.value.format(fps) })
})

const canToggle = computed(() => availability.isMoonrakerConnected)

function toggle(key: 'enabled' | 'autorender', event: Event): void {
  const input = event.target as HTMLInputElement
  void recording.setSetting(key, input.checked).then((ok) => {
    if (!ok) input.checked = recording.settings?.[key] ?? !input.checked
  })
}
</script>

<template>
  <section
    v-if="settings"
    class="machine-status-panel timelapse-recording"
    aria-labelledby="timelapse-recording-heading"
  >
    <header class="machine-panel-heading">
      <AppIcon name="timelapse" class="size-5 text-action" aria-hidden="true" />
      <h2 id="timelapse-recording-heading">{{ t('timelapse.recording.title') }}</h2>
      <div class="machine-panel-heading__actions">
        <RouterLink
          :to="{ name: 'settings' }"
          class="button button--quiet button--sm"
          @click="setActiveCategory('timelapse')"
        >
          {{ t('timelapse.recording.settings') }}
        </RouterLink>
      </div>
    </header>

    <p v-if="warning" class="machine-panel-summary timelapse-recording__warning" role="status">
      <AppIcon name="warning" class="size-4 shrink-0" aria-hidden="true" />
      <span>{{ warning }}</span>
    </p>
    <p v-else class="machine-panel-summary">{{ summary }}</p>

    <div v-if="!macrosMissing" class="timelapse-recording__body">
      <img
        v-if="recording.lastFrameUrl"
        class="timelapse-recording__frame"
        :src="recording.lastFrameUrl"
        :alt="t('timelapse.recording.lastFrame')"
        decoding="async"
      />
      <span v-else class="timelapse-recording__frame" aria-hidden="true"></span>

      <dl class="machine-host__stats">
        <div v-if="recording.render" class="machine-stat">
          <dt>{{ t('timelapse.recording.renderedLabel') }}</dt>
          <dd class="machine-stat__value">
            <template v-if="recording.render.progress !== null">
              <strong>{{ wholeNumber.format(recording.render.progress) }}</strong>
              <span>{{ t('timelapse.recording.percent') }}</span>
            </template>
            <strong v-else>{{ t('timelapse.noValue') }}</strong>
          </dd>
          <dd class="machine-stat__detail">
            {{
              t('timelapse.recording.startedAt', {
                time: timeFormatter.format(recording.render.startedAt),
              })
            }}
          </dd>
        </div>
        <div v-else class="machine-stat">
          <dt>{{ t('timelapse.recording.framesLabel') }}</dt>
          <dd class="machine-stat__value">
            <strong>{{ wholeNumber.format(recording.frameCount) }}</strong>
          </dd>
          <dd class="machine-stat__detail">
            {{
              recording.lastFrameAt === null
                ? modeLabel
                : t('timelapse.recording.lastAt', {
                    time: timeFormatter.format(recording.lastFrameAt),
                  })
            }}
          </dd>
        </div>
        <div class="machine-stat">
          <dt>{{ t('timelapse.recording.videoLabel') }}</dt>
          <dd class="machine-stat__value">
            <template v-if="recording.estimate">
              <strong>{{ oneDecimal.format(recording.estimate.seconds) }}</strong>
              <span>{{ t('timelapse.recording.seconds') }}</span>
            </template>
            <strong v-else>{{ t('timelapse.noValue') }}</strong>
          </dd>
          <dd class="machine-stat__detail">{{ fpsDetail }}</dd>
        </div>
      </dl>

      <AppProgressBar
        v-if="recording.render"
        :value="recording.render.progress ?? 0"
        :label="t('timelapse.recording.renderProgress')"
      />
    </div>

    <div class="timelapse-recording__controls">
      <label class="check-row">
        <input
          type="checkbox"
          :checked="settings.enabled"
          :disabled="!canToggle || recording.isBlocked('enabled')"
          @change="toggle('enabled', $event)"
        />
        <span>{{ t('timelapse.recording.recordPrints') }}</span>
      </label>
      <label class="check-row">
        <input
          type="checkbox"
          :checked="settings.autorender"
          :disabled="!canToggle || recording.isBlocked('autorender')"
          @change="toggle('autorender', $event)"
        />
        <span>{{ t('timelapse.recording.autorender') }}</span>
      </label>
      <AppButton
        size="sm"
        :variant="recording.canRender ? 'primary' : undefined"
        :label="t('timelapse.recording.render')"
        :pending="recording.isRendering"
        :disabled="!recording.canRender"
        @click="recording.startRender()"
      />
    </div>
  </section>
</template>
