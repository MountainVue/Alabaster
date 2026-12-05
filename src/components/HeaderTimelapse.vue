<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AppIcon from '@/components/AppIcon.vue'
import { useAvailability } from '@/composables/useAvailability'
import { useServerCapabilitiesStore } from '@/stores/serverCapabilities'
import { useTimelapseRecordingStore } from '@/stores/timelapseRecording'

/**
 * Whether moonraker-timelapse will record the next print, from every page:
 * recording parks the head for each frame, which surprises anyone who forgot
 * it was on. Display only; Settings' Timelapse card is where it is changed.
 * Absent entirely on a printer without the component.
 */
const { t } = useI18n({ useScope: 'global' })
const capabilities = useServerCapabilitiesStore()
const recording = useTimelapseRecordingStore()
const { availability } = useAvailability('moonraker')

/**
 * Only once `server.info` has named the component: the capabilities store
 * answers yes while nothing is reported, and holding the recording store
 * then would poll a method most printers do not have.
 */
const hasComponent = computed(() => capabilities.components?.includes('timelapse') ?? false)

let holding = false
watch(
  hasComponent,
  (present) => {
    if (present && !holding) recording.start()
    else if (!present && holding) recording.stop()
    holding = present
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  if (holding) recording.stop()
  holding = false
})

const enabled = computed(() =>
  hasComponent.value && recording.settings ? recording.settings.enabled : null,
)
const label = computed(() =>
  enabled.value ? t('header.timelapse.enabled') : t('header.timelapse.disabled'),
)
</script>

<template>
  <Transition name="header-timelapse">
    <span
      v-if="enabled !== null"
      class="header-status header-timelapse text-xs font-semibold"
      :class="[
        `header-timelapse--${availability.phase}`,
        enabled ? 'header-timelapse--enabled' : 'header-timelapse--disabled',
      ]"
      tabindex="0"
      :aria-label="label"
    >
      <AppIcon
        :name="enabled ? 'timelapse' : 'timelapseStopped'"
        class="header-timelapse__icon"
        aria-hidden="true"
      />
      <span class="header-status__label" aria-hidden="true">{{ label }}</span>
    </span>
  </Transition>
</template>
