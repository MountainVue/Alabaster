import { beforeEach, describe, expect, it } from 'vitest'

import { useSidebar } from '@/composables/useSidebar'

describe('sidebar preference', () => {
  const sidebar = useSidebar()

  beforeEach(() => {
    sidebar.setSidebarCollapsed(false)
    sidebar.setSidebarAutoHidden(false)
  })

  it('persists the collapsed state locally', () => {
    sidebar.toggleSidebar()

    expect(sidebar.isSidebarCollapsed.value).toBe(true)
    expect(localStorage.getItem('alabaster.sidebar.collapsed')).toBe('true')

    sidebar.toggleSidebar()

    expect(sidebar.isSidebarCollapsed.value).toBe(false)
    expect(localStorage.getItem('alabaster.sidebar.collapsed')).toBe('false')
  })

  it('persists auto-hide without touching the collapsed state', () => {
    sidebar.setSidebarAutoHidden(true)

    expect(sidebar.isSidebarAutoHidden.value).toBe(true)
    expect(localStorage.getItem('alabaster.sidebar.autoHide')).toBe('true')
    expect(sidebar.isSidebarCollapsed.value).toBe(false)

    sidebar.setSidebarCollapsed(true)
    sidebar.setSidebarAutoHidden(false)

    expect(sidebar.isSidebarCollapsed.value).toBe(true)
  })
})
