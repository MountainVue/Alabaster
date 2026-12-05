<script setup lang="ts">
import { inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { routerKey } from 'vue-router'

import SurfaceSection from '@/components/dashboard/SurfaceSection.vue'
import TimelapseCardSettingsFields from '@/components/dashboard/modules/TimelapseCardSettingsFields.vue'
import { useSettingsCategory } from '@/composables/useSettingsCategory'

/**
 * The card's own options, then the way to the rest of the printer's timelapse
 * settings. Those stay on Settings › Timelapse rather than being repeated here:
 * they are the printer's, shared by every interface, and one place edits them.
 */
const { t } = useI18n({ useScope: 'global' })
const { setActiveCategory } = useSettingsCategory()
// Injected with a default rather than `useRouter()`, so a pane mounted outside
// the app — every settings-pane spec — renders without a router to warn about.
const router = inject(routerKey, null)

function openTimelapseSettings(): void {
  setActiveCategory('timelapse')
  void router?.push({ name: 'settings' })
}
</script>

<template>
  <SurfaceSection :title="t('dashboard.surface.cardSection')">
    <TimelapseCardSettingsFields mode="pane" />
  </SurfaceSection>
  <SurfaceSection divided :title="t('dashboard.timelapse.recordingSection')">
    <div class="settings-row">
      <button type="button" class="text-action" @click="openTimelapseSettings">
        {{ t('dashboard.timelapse.allSettings') }}
      </button>
    </div>
  </SurfaceSection>
</template>
