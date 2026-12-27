import { onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * Fullscreen for the whole application rather than for one element in it.
 *
 * The shell is exactly as tall as the viewport and every page scrolls inside
 * it, so the document never scrolls and a phone browser never retracts its own
 * bars. Asking for fullscreen is the only way a page can take that space back.
 *
 * `isSupported` is false where the browser refuses fullscreen for anything but
 * a video, which is every browser on an iPhone. The control is not rendered
 * there; adding the page to the home screen is the route on those, through the
 * manifest in `public/`.
 */
export function useAppFullscreen() {
  const isSupported = document.fullscreenEnabled === true
  const isActive = ref(document.fullscreenElement !== null)

  function sync(): void {
    isActive.value = document.fullscreenElement !== null
  }

  async function toggle(): Promise<void> {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      // A browser or an embedding context that refuses fullscreen needs no
      // explanation the user can act on.
    }
  }

  onMounted(() => document.addEventListener('fullscreenchange', sync))
  onBeforeUnmount(() => document.removeEventListener('fullscreenchange', sync))

  return { isSupported, isActive, toggle }
}
