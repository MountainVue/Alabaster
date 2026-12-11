import { onBeforeUnmount, onMounted, ref } from 'vue'

import type { DashboardViewport } from '@/dashboard/layout'

export function dashboardViewportForWidth(width: number): DashboardViewport {
  if (width >= 1024) return 'desktop'
  if (width >= 640) return 'tablet'
  return 'mobile'
}

export function useDashboardViewport() {
  const viewport = ref<DashboardViewport>(dashboardViewportForWidth(window.innerWidth))

  /*
   * Held while anything is fullscreen. Each viewport has its own column layout,
   * so crossing a breakpoint moves cards between columns, and a card that moves
   * is unmounted and mounted again. A phone turned on its side crosses one, and
   * the browser leaves fullscreen the moment the fullscreen element is removed
   * from the document: rotating a fullscreen camera closed it. The layout
   * catches up when fullscreen ends.
   */
  function update(): void {
    if (document.fullscreenElement) return
    viewport.value = dashboardViewportForWidth(window.innerWidth)
  }

  onMounted(() => {
    window.addEventListener('resize', update, { passive: true })
    document.addEventListener('fullscreenchange', update)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('resize', update)
    document.removeEventListener('fullscreenchange', update)
  })

  return { viewport }
}
