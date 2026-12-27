import { readonly, ref } from 'vue'

const sidebarStorageKey = 'alabaster.sidebar.collapsed'
const sidebarAutoHideStorageKey = 'alabaster.sidebar.autoHide'

function readFlag(key: string): boolean {
  return localStorage.getItem(key) === 'true'
}

const isSidebarCollapsed = ref(readFlag(sidebarStorageKey))
const isSidebarAutoHidden = ref(readFlag(sidebarAutoHideStorageKey))

function setSidebarCollapsed(isCollapsed: boolean): void {
  isSidebarCollapsed.value = isCollapsed
  localStorage.setItem(sidebarStorageKey, String(isCollapsed))
}

/**
 * Leaves the collapsed flag alone, so turning auto-hide off returns the
 * sidebar to whichever state the reader last chose for it.
 */
function setSidebarAutoHidden(isAutoHidden: boolean): void {
  isSidebarAutoHidden.value = isAutoHidden
  localStorage.setItem(sidebarAutoHideStorageKey, String(isAutoHidden))
}

export function useSidebar() {
  return {
    isSidebarAutoHidden: readonly(isSidebarAutoHidden),
    setSidebarAutoHidden,
    isSidebarCollapsed: readonly(isSidebarCollapsed),
    setSidebarCollapsed,
    toggleSidebar: () => setSidebarCollapsed(!isSidebarCollapsed.value),
  }
}
