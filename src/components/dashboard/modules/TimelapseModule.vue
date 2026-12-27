<script setup lang="ts">
/**
 * The newest rendered timelapse and the recording choices people change
 * between prints: whether the next print is recorded, how frames are taken,
 * whether the head parks for each frame, and whether it renders by itself. Every other recording setting is the
 * printer's, edited on Settings › Timelapse; the gallery is the Timelapse page.
 *
 * Every control is a Moonraker call, so the card needs Moonraker and nothing
 * from Klipper.
 */
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import AppButton from '@/components/AppButton.vue'
import AppIcon from '@/components/AppIcon.vue'
import AppProgressBar from '@/components/AppProgressBar.vue'
import AppDashboardModule from '@/components/dashboard/AppDashboardModule.vue'
import TimelapseQuickSettings from '@/components/dashboard/modules/TimelapseQuickSettings.vue'
import { useMoonrakerMediaUrl } from '@/composables/useMoonrakerMediaUrl'
import { configBoolean, useDashboardModule } from '@/dashboard/context'
import { createDateTimeFormatter } from '@/i18n/formats'
import { useAvailabilityStore } from '@/stores/availability'
import { useTimelapseStore } from '@/stores/timelapse'
import {
  timelapseModes,
  useTimelapseRecordingStore,
  type TimelapseMode,
} from '@/stores/timelapseRecording'

const { locale, t } = useI18n({ useScope: 'global' })
const { config, isSettingsOpen } = useDashboardModule('timelapse')
const timelapse = useTimelapseStore()
const recording = useTimelapseRecordingStore()
const availability = useAvailabilityStore()

onMounted(() => {
  timelapse.start()
  recording.start()
})
onBeforeUnmount(() => {
  timelapse.stop()
  recording.stop()
})

const showVideo = computed(() => configBoolean(config.value, 'showVideo', true))
const showRecording = computed(() => configBoolean(config.value, 'showRecording', true))

const settings = computed(() => recording.settings)
const latest = computed(() => timelapse.videos[0] ?? null)
const { url: latestUrl, renew: renewLatestUrl } = useMoonrakerMediaUrl(() =>
  latest.value ? timelapse.urlFor(latest.value) : null,
)
const latestPoster = computed(() =>
  latest.value ? (timelapse.previewUrlFor(latest.value) ?? undefined) : undefined,
)
const recordedAt = computed(() =>
  latest.value ? createDateTimeFormatter(locale.value).format(latest.value.recordedAt * 1000) : '',
)
const wholeNumber = computed(() => new Intl.NumberFormat(locale.value))

const emptyMessage = computed(() =>
  timelapse.failed ? t('timelapse.failed') : t('timelapse.empty'),
)

function disabled(key: 'enabled' | 'mode' | 'parkhead' | 'autorender'): boolean {
  return !availability.isMoonrakerConnected || recording.isBlocked(key)
}

function toggle(key: 'enabled' | 'parkhead' | 'autorender', event: Event): void {
  const input = event.target as HTMLInputElement
  void recording.setSetting(key, input.checked).then((ok) => {
    if (!ok) input.checked = recording.settings?.[key] ?? !input.checked
  })
}

function chooseMode(mode: TimelapseMode): void {
  void recording.setSetting('mode', mode)
}
</script>

<template>
  <AppDashboardModule :open="isSettingsOpen">
    <template #quick-settings>
      <TimelapseQuickSettings />
    </template>

    <div v-if="showVideo" class="timelapse-card__latest">
      <div class="timelapse-stage">
        <!--
          No autoplay and nothing fetched beyond the header until asked: the
          card sits on a dashboard that is open for hours, served by a Pi.
          `key` gives each new render a fresh element, since a `src` swap on a
          playing element keeps the old frame.
        -->
        <video
          v-if="latest && latestUrl"
          :key="latest.path"
          controls
          :preload="latestPoster ? 'none' : 'metadata'"
          :poster="latestPoster"
          :src="latestUrl"
          :aria-label="latest.printName"
          @error="renewLatestUrl"
        ></video>
        <p v-else class="timelapse-card__empty text-sm text-muted">{{ emptyMessage }}</p>
      </div>
      <div v-if="latest" class="timelapse-card__caption">
        <div class="min-w-0">
          <p class="truncate text-card-title selectable">{{ latest.printName }}</p>
          <p class="text-xs text-muted">{{ recordedAt }}</p>
        </div>
        <RouterLink :to="{ name: 'timelapse' }" class="button button--quiet button--xs shrink-0">
          {{ t('dashboard.timelapse.allVideos') }}
        </RouterLink>
      </div>
    </div>

    <div v-if="showRecording && settings" class="timelapse-card__recording">
      <div v-if="recording.render" class="timelapse-card__render">
        <p class="text-xs text-muted" role="status">
          {{
            recording.render.progress === null
              ? t('timelapse.recording.renderingUnknown')
              : t('dashboard.timelapse.renderProgress', {
                  percent: wholeNumber.format(recording.render.progress),
                })
          }}
        </p>
        <AppProgressBar
          :value="recording.render.progress ?? 0"
          :label="t('timelapse.recording.renderProgress')"
        />
      </div>

      <label class="check-row">
        <input
          type="checkbox"
          :checked="settings.enabled"
          :disabled="disabled('enabled')"
          @change="toggle('enabled', $event)"
        />
        <span>{{ t('timelapse.recording.recordPrints') }}</span>
      </label>
      <p v-if="recording.isBlocked('enabled')" class="timelapse-settings__locked">
        <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
        {{ t('timelapseSettings.locked') }}
      </p>

      <div class="timelapse-card__mode">
        <span class="text-sm text-muted">{{ t('timelapseSettings.takeFrame') }}</span>
        <div class="segmented" role="group" :aria-label="t('timelapseSettings.takeFrame')">
          <AppButton
            v-for="mode in timelapseModes"
            :key="mode"
            size="sm"
            :label="t(`timelapseSettings.mode.${mode}`)"
            :aria-pressed="settings.mode === mode"
            :disabled="disabled('mode')"
            @click="chooseMode(mode)"
          />
        </div>
      </div>
      <p v-if="recording.isBlocked('mode')" class="timelapse-settings__locked">
        <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
        {{ t('timelapseSettings.locked') }}
      </p>

      <label class="check-row">
        <input
          type="checkbox"
          :checked="settings.parkhead"
          :disabled="disabled('parkhead')"
          @change="toggle('parkhead', $event)"
        />
        <span>{{ t('timelapseSettings.parkhead') }}</span>
      </label>
      <p v-if="recording.isBlocked('parkhead')" class="timelapse-settings__locked">
        <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
        {{ t('timelapseSettings.locked') }}
      </p>

      <label class="check-row">
        <input
          type="checkbox"
          :checked="settings.autorender"
          :disabled="disabled('autorender')"
          @change="toggle('autorender', $event)"
        />
        <span>{{ t('timelapse.recording.autorender') }}</span>
      </label>
      <p v-if="recording.isBlocked('autorender')" class="timelapse-settings__locked">
        <AppIcon name="lock" class="size-4 shrink-0" aria-hidden="true" />
        {{ t('timelapseSettings.locked') }}
      </p>
    </div>
    <p v-else-if="showRecording && recording.loadFailed" class="text-sm text-muted" role="status">
      {{ t('timelapseSettings.failed') }}
    </p>
  </AppDashboardModule>
</template>
