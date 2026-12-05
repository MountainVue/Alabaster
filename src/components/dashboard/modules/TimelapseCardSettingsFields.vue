<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import QuickSettingToggle from '@/components/dashboard/QuickSettingToggle.vue'
import { configBoolean, useDashboardModule } from '@/dashboard/context'
import { timelapseDefaultQuickKeys } from '@/dashboard/quickSettingDefaults'
import { useQuickSettings } from '@/dashboard/quickSettings'

/**
 * Which of the card's two sections render, shared verbatim between the pane
 * and the card's quick layer — see `docs/design/settings-surface.md`.
 */
const props = defineProps<{ mode: 'pane' | 'quick' }>()

const { t } = useI18n({ useScope: 'global' })
const { config, updateConfig } = useDashboardModule('timelapse')
const quick = useQuickSettings(config, updateConfig, timelapseDefaultQuickKeys, () => props.mode)

const rows = computed(() => [
  {
    key: 'showVideo',
    label: t('dashboard.timelapse.showVideo'),
    checked: configBoolean(config.value, 'showVideo', true),
  },
  {
    key: 'showRecording',
    label: t('dashboard.timelapse.showRecording'),
    checked: configBoolean(config.value, 'showRecording', true),
  },
])
</script>

<template>
  <template v-for="row in rows" :key="row.key">
    <div v-if="quick.visible(row.key)" class="settings-row">
      <label class="check-row">
        <input
          type="checkbox"
          :checked="row.checked"
          @change="updateConfig({ [row.key]: !row.checked })"
        />
        <span>{{ row.label }}</span>
      </label>
      <QuickSettingToggle
        v-if="mode === 'pane'"
        :label="row.label"
        :shown="quick.isQuick(row.key)"
        @toggle="quick.setQuick(row.key, $event)"
      />
    </div>
  </template>
</template>
