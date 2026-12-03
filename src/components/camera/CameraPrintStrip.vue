<script setup lang="ts">
/**
 * The Camera page's print strip: what the printer is doing, in one row under
 * the picture, with the two controls worth reaching while watching.
 *
 * The Print card's facts, not a copy of the card. Progress, layer, elapsed and
 * finish time are read the way the card reads them with its default settings,
 * and Pause and Cancel carry the same guards. Nothing that starts a print is
 * here: the page is for watching one.
 *
 * The strip keeps its height in every state, so a print starting or ending
 * never resizes the picture above it.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AppButton from '@/components/AppButton.vue'
import AppProgressBar from '@/components/AppProgressBar.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { printProgressFraction } from '@/components/dashboard/modules/printCardSettings'
import { useActionGuard } from '@/composables/useActionGuard'
import { createTimeFormatter } from '@/i18n/formats'
import { gcodeDisplayName } from '@/services/moonraker/files'
import { useConfirmationsStore } from '@/stores/confirmations'
import { usePrinterStore } from '@/stores/printer'

const { locale, t } = useI18n({ useScope: 'global' })
const printer = usePrinterStore()
const confirmations = useConfirmationsStore()

const confirmingPause = ref(false)
const confirmingCancel = ref(false)

const percentFormatter = computed(
  () => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 0 }),
)
const oneDecimalFormatter = computed(
  () => new Intl.NumberFormat(locale.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
)
const clockFormatter = computed(() => createTimeFormatter(locale.value))

const stateLabel = computed(() => t(`dashboard.print.state.${printer.printStats.state}`))
const filename = computed(() => printer.printStats.filename || null)

const progressFraction = computed(() =>
  printProgressFraction(
    {},
    {
      file: printer.progress,
      slicer: printer.slicerProgress,
      filament: printer.filamentProgress,
    },
  ),
)
const progressPercent = computed(
  () =>
    `${percentFormatter.value.format(progressFraction.value * 100)}${t('dashboard.percentUnit')}`,
)

const layerLabel = computed(() => {
  const { current, total } = printer.layer
  if (current === null) return null
  return total === null ? String(current) : t('dashboard.print.layerOf', { current, total })
})

const heightLabel = computed(() => {
  const height = printer.heightProgress
  if (!height || layerLabel.value !== null) return null
  return t('dashboard.print.heightOf', {
    current: oneDecimalFormatter.value.format(height.current),
    total: oneDecimalFormatter.value.format(height.total),
  })
})

const finishLabel = computed(() => {
  const remaining = printer.remainingSeconds
  if (remaining === null || !printer.isPrinting) return null
  return clockFormatter.value.format(new Date(Date.now() + remaining * 1000))
})

const finishedFilamentLabel = computed(() => {
  const used = printer.printStats.filamentUsed
  if (!used) return null
  return t('dashboard.print.metres', { value: oneDecimalFormatter.value.format(used / 1000) })
})

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return t('dashboard.unavailableValue')
  const totalMinutes = Math.max(0, Math.round(seconds / 60))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return hours > 0
    ? t('dashboard.duration.hoursMinutes', { hours, minutes })
    : t('dashboard.duration.minutes', { minutes })
}

const pauseGuard = useActionGuard({
  tier: 'terminal',
  emphasis: 'neutral',
  key: 'cameraPausePrint',
})
const cancelGuard = useActionGuard({ tier: 'terminal', key: 'cameraCancelPrint' })

function requestPause(): void {
  pauseGuard.request(
    () => void printer.pausePrint(),
    () => (confirmingPause.value = true),
  )
}

function requestCancel(): void {
  cancelGuard.request(
    () => void printer.cancelPrint(),
    () => (confirmingCancel.value = true),
  )
}

async function confirmPause(): Promise<void> {
  confirmingPause.value = false
  await printer.pausePrint()
}

async function confirmCancel(): Promise<void> {
  confirmingCancel.value = false
  await printer.cancelPrint()
}
</script>

<template>
  <section class="camera-job" :aria-label="t('cameraPage.print')">
    <img
      v-if="filename && printer.thumbnailUrl"
      class="camera-job__thumb"
      :src="printer.thumbnailUrl"
      alt=""
    />
    <div class="camera-job__file">
      <p class="text-eyebrow text-data-sky">{{ stateLabel }}</p>
      <p
        v-if="filename"
        class="mt-1 truncate text-lg font-black tracking-[-0.035em]"
        :title="filename"
      >
        {{ gcodeDisplayName(filename) }}
      </p>
    </div>

    <div v-if="printer.hasActivePrint" class="camera-job__progress">
      <AppProgressBar :value="progressFraction * 100" :label="t('dashboard.print.progress')" />
      <dl class="camera-job__stats text-xs">
        <div>
          <dt class="text-muted">{{ t('dashboard.print.progress') }}</dt>
          <dd class="mt-1 font-mono font-black tabular-nums">{{ progressPercent }}</dd>
        </div>
        <div v-if="layerLabel || heightLabel">
          <dt class="text-muted">
            {{ layerLabel ? t('dashboard.print.layer') : t('dashboard.print.height') }}
          </dt>
          <dd class="mt-1 font-mono font-black tabular-nums">{{ layerLabel ?? heightLabel }}</dd>
        </div>
        <div>
          <dt class="text-muted">{{ t('dashboard.print.elapsed') }}</dt>
          <dd class="mt-1 font-mono font-black tabular-nums">
            {{ formatDuration(printer.printStats.printDuration) }}
          </dd>
        </div>
        <div>
          <dt class="text-muted">
            {{ finishLabel ? t('dashboard.print.finishesAt') : t('dashboard.print.remaining') }}
          </dt>
          <dd class="mt-1 font-mono font-black tabular-nums">
            {{ finishLabel ?? formatDuration(printer.remainingSeconds) }}
          </dd>
        </div>
      </dl>
    </div>
    <div v-else-if="filename" class="camera-job__progress">
      <dl class="camera-job__stats text-xs">
        <div>
          <dt class="text-muted">{{ t('dashboard.print.totalTime') }}</dt>
          <dd class="mt-1 font-mono font-black tabular-nums">
            {{ formatDuration(printer.printStats.totalDuration) }}
          </dd>
        </div>
        <div>
          <dt class="text-muted">{{ t('dashboard.print.printingTime') }}</dt>
          <dd class="mt-1 font-mono font-black tabular-nums">
            {{ formatDuration(printer.printStats.printDuration) }}
          </dd>
        </div>
        <div v-if="finishedFilamentLabel">
          <dt class="text-muted">{{ t('dashboard.print.filament') }}</dt>
          <dd class="mt-1 font-mono font-black tabular-nums">{{ finishedFilamentLabel }}</dd>
        </div>
      </dl>
    </div>

    <div v-if="printer.hasActivePrint" class="camera-job__actions">
      <AppButton
        v-if="printer.isPrinting"
        :guard="pauseGuard"
        icon="pause"
        :label="t('dashboard.print.pause')"
        :disabled="printer.pendingCommands.pause"
        @click="requestPause"
      />
      <AppButton
        v-else
        variant="primary"
        icon="play"
        :label="t('dashboard.print.resume')"
        :disabled="printer.pendingCommands.resume"
        @click="printer.resumePrint"
      />
      <AppButton
        size="sm"
        :guard="cancelGuard"
        icon="stop"
        :label="t('dashboard.print.cancel')"
        :disabled="printer.pendingCommands.cancel"
        @click="requestCancel"
      />
    </div>
  </section>

  <ConfirmDialog
    :open="confirmingPause"
    :title="t('dashboard.print.confirmPauseTitle')"
    :description="t('dashboard.print.confirmPause')"
    :confirm-label="t('dashboard.print.pause')"
    show-skip-option
    @confirm="confirmPause"
    @cancel="confirmingPause = false"
    @skip="confirmations.setSkip('cameraPausePrint', true)"
  />
  <ConfirmDialog
    :open="confirmingCancel"
    :title="t('dashboard.print.confirmCancelTitle')"
    :description="t('dashboard.print.confirmCancel')"
    :confirm-label="t('dashboard.print.cancelPrint')"
    :cancel-label="t('dashboard.print.keepPrinting')"
    tone="danger"
    show-skip-option
    @confirm="confirmCancel"
    @cancel="confirmingCancel = false"
    @skip="confirmations.setSkip('cameraCancelPrint', true)"
  />
</template>
