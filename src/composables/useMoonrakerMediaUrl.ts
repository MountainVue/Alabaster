import { ref, watch, type Ref } from 'vue'

import { moonrakerMediaUrlNeedsToken, withMoonrakerToken } from '@/services/moonraker'
import { useMoonrakerStore } from '@/stores/moonraker'

/**
 * The URL to hand a media element for a file on the printer, carrying a token
 * where the user is logged in.
 *
 * The URL does not follow the token when it is renewed, since a changed `src`
 * restarts a video that is playing. Bind `renew` to the element's `error` event
 * instead: a page left open past the token's lifetime then gets a fresh URL,
 * and a file that fails for another reason keeps the same one.
 */
export function useMoonrakerMediaUrl(source: () => string | null): {
  url: Ref<string | null>
  renew: () => Promise<void>
} {
  const moonraker = useMoonrakerStore()
  const url = ref<string | null>(null)
  let generation = 0

  async function resolve(file: string): Promise<void> {
    const current = ++generation
    const token = await moonraker.accessToken()
    if (current === generation)
      url.value = token ? withMoonrakerToken(file, 'access_token', token) : file
  }

  async function renew(): Promise<void> {
    const file = source()
    if (file && moonraker.hasSession && moonrakerMediaUrlNeedsToken(file)) await resolve(file)
  }

  watch(
    [source, () => moonraker.hasSession],
    ([file, hasSession]) => {
      generation += 1
      if (!file || !hasSession || !moonrakerMediaUrlNeedsToken(file)) {
        url.value = file
        return
      }
      url.value = null
      void resolve(file)
    },
    { immediate: true },
  )

  return { url, renew }
}
