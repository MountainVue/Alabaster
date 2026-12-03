import { ref } from 'vue'

/**
 * What the Camera page shows for each printer: the camera picked in its
 * switcher, and whether "All cameras" is on.
 *
 * Module-level state rather than a store, like `useFarmCameraChoice`: a
 * display preference nothing outside the page reads. Keyed by printer id so a
 * second printer keeps its own choice, and kept across reloads because the
 * camera worth watching on a machine is usually the one watched last time.
 * The camera is kept while "All cameras" is on, so leaving it returns to the
 * same picture. A uid that no longer exists falls back to the first enabled
 * camera at the call site.
 */

export interface CameraPageChoice {
  camera: string | null
  all: boolean
}

const storageKey = 'alabaster.cameraPage.view'

function readChoice(value: unknown): CameraPageChoice | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const { camera, all } = value as Record<string, unknown>
  return { camera: typeof camera === 'string' ? camera : null, all: all === true }
}

function readStorage(): Record<string, CameraPageChoice> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}')
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const entries = Object.entries(parsed as Record<string, unknown>).flatMap(([id, value]) => {
      const choice = readChoice(value)
      return choice ? [[id, choice] as const] : []
    })
    return Object.fromEntries(entries)
  } catch {
    return {}
  }
}

const chosen = ref<Record<string, CameraPageChoice>>(readStorage())

function persist(): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(chosen.value))
  } catch {
    // Unavailable storage costs the choice after the next reload and nothing else.
  }
}

export function useCameraPageChoice() {
  function choiceFor(printerId: string): CameraPageChoice {
    return chosen.value[printerId] ?? { camera: null, all: false }
  }

  function update(printerId: string, patch: Partial<CameraPageChoice>): void {
    chosen.value = { ...chosen.value, [printerId]: { ...choiceFor(printerId), ...patch } }
    persist()
  }

  return {
    choiceFor,
    chooseCamera: (printerId: string, uid: string) =>
      update(printerId, { camera: uid, all: false }),
    showAll: (printerId: string) => update(printerId, { all: true }),
  }
}
