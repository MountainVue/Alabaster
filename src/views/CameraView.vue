<script setup lang="ts">
/**
 * The Camera page: one camera as large as the window allows, a switcher when
 * the printer has several, and a strip with the print's state and its pause
 * and cancel controls. See `navigation-plan.md` for why this earns a rail slot
 * where the tile's own fullscreen did not.
 *
 * A `workspace-page`: the picture takes whatever height is left under the
 * heading and the strip, and nothing on the route scrolls.
 *
 * Every enabled camera has one tile, kept mounted whichever arrangement is
 * showing. In the single arrangement only the chosen tile is selected, so only
 * its stream runs; switching cameras, or switching to "All cameras" and back,
 * changes which tiles are selected and never re-signals a WebRTC connection.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import AppButton from '@/components/AppButton.vue'
import AppIcon from '@/components/AppIcon.vue'
import AvailabilityRegion from '@/components/AvailabilityRegion.vue'
import CameraPrintStrip from '@/components/camera/CameraPrintStrip.vue'
import CameraTile from '@/components/camera/CameraTile.vue'
import PageHeading from '@/components/PageHeading.vue'
import { useCameraPageChoice } from '@/composables/useCameraPageChoice'
import { usePrintersStore } from '@/stores/printers'
import { useWebcamsStore } from '@/stores/webcams'

const { t } = useI18n({ useScope: 'global' })
const webcams = useWebcamsStore()
const printers = usePrintersStore()
const { choiceFor, chooseCamera, showAll } = useCameraPageChoice()

const cameras = computed(() => webcams.enabledCameras)
const choice = computed(() => choiceFor(printers.activeId))

const selected = computed(
  () => cameras.value.find((camera) => camera.uid === choice.value.camera) ?? cameras.value[0],
)

const isAll = computed(() => choice.value.all && cameras.value.length > 1)

/**
 * As square a grid as the count allows: two cameras side by side, three or
 * four two by two. The cell is 16:9 whatever the camera's shape, as on the
 * Camera card's grid, so mismatched cameras still read as one row of equals.
 */
const gridShape = computed(() => {
  const columns = Math.ceil(Math.sqrt(cameras.value.length))
  return {
    '--camera-columns': String(columns),
    '--camera-rows': String(Math.ceil(cameras.value.length / columns)),
  }
})

type EmptyReason = 'failed' | 'allDisabled' | 'none'

const emptyReason = computed<EmptyReason>(() => {
  if (webcams.failed) return 'failed'
  return webcams.cameras.length > 0 ? 'allDisabled' : 'none'
})

const emptyTitle = computed(() =>
  emptyReason.value === 'allDisabled'
    ? t('cameraPage.allDisabled')
    : t(`dashboard.camera.empty.${emptyReason.value}`),
)

const emptyHint = computed(() =>
  emptyReason.value === 'allDisabled'
    ? t('cameraPage.allDisabledHint')
    : t(`dashboard.camera.emptyHint.${emptyReason.value}`),
)
</script>

<template>
  <section class="workspace-page camera-page">
    <PageHeading :title="t('cameraPage.title')" />

    <AvailabilityRegion requires="moonraker" class="camera-page__region">
      <div class="camera-page__viewer camera-stage">
        <template v-if="cameras.length > 0">
          <div
            v-if="cameras.length > 1"
            class="camera-tabs"
            role="group"
            :aria-label="t('cameraPage.cameras')"
          >
            <AppButton
              v-for="camera in cameras"
              :key="camera.uid"
              on-strong
              size="sm"
              :label="camera.name"
              :aria-current="!isAll && camera.uid === selected?.uid"
              @click="chooseCamera(printers.activeId, camera.uid)"
            />
            <AppButton
              class="camera-page__all"
              on-strong
              size="sm"
              :label="t('cameraPage.allCameras')"
              :aria-current="isAll"
              @click="showAll(printers.activeId)"
            />
          </div>

          <div class="camera-page__stage">
            <div
              class="camera-page__tiles"
              :class="{ 'camera-page__grid': isAll }"
              :style="isAll ? gridShape : undefined"
            >
              <CameraTile
                v-for="camera in cameras"
                :key="camera.uid"
                :camera="camera"
                :selected="isAll || camera.uid === selected?.uid"
                :class="{ 'camera-tile--hidden': !isAll && camera.uid !== selected?.uid }"
                :fit="isAll ? 'cover' : 'contain'"
              />
            </div>
          </div>
        </template>

        <div v-else class="camera-stage__empty camera-page__empty">
          <div class="grid justify-items-center">
            <AppIcon
              :name="emptyReason === 'failed' ? 'cameraNoSignal' : 'cameraOff'"
              class="size-8"
              aria-hidden="true"
            />
            <p class="mt-3 text-section-title">{{ emptyTitle }}</p>
            <p class="mt-1 max-w-xs text-center text-xs leading-5 text-muted">{{ emptyHint }}</p>
            <AppButton
              v-if="webcams.failed"
              on-strong
              :label="t('dashboard.camera.retry')"
              class="mt-4"
              :disabled="webcams.isLoading"
              @click="webcams.refresh()"
            />
          </div>
        </div>
      </div>

      <AvailabilityRegion requires="klipper" disable-interaction class="camera-page__job">
        <CameraPrintStrip />
      </AvailabilityRegion>
    </AvailabilityRegion>
  </section>
</template>
