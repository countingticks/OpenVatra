import { useEffect, useMemo, useRef } from 'react'
import { DialogHost } from './DialogHost'
import { ErrorBoundary } from './ErrorBoundary'
import { Sidebar } from './Sidebar'
import { Routes } from './Routes'
import { TitleBar } from './TitleBar'
import { useAppShortcuts } from './useAppShortcuts'
import { useApplyMotion } from './useApplyMotion'
import { useFloatingSidebar } from './useFloatingSidebar'
import { useSidebarShortcut } from './useSidebarShortcut'
import { useTabShortcuts } from './useTabShortcuts'
import { useAppSelector } from '@app/store/hooks'
import { selectActiveTab, selectSidebarOpen } from '@app/store/uiSlice'
import { sidebarId } from './tabs'
import { CommandsProvider } from '@app/ui/commands'
import { FloatingPanelProvider, type FloatingPanel } from '@app/ui/floatingPanel'

export function Shell(): React.JSX.Element {
  useTabShortcuts()
  useSidebarShortcut()
  useAppShortcuts()
  useApplyMotion()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const activeTab = useAppSelector(selectActiveTab)
  const sidebarToggle = useRef<HTMLButtonElement>(null)
  const sidebar = useFloatingSidebar(sidebarToggle)

  // Ctrl+B can hide the sidebar while focus is on one of its tabs; focus would then fall back to the page and
  // keyboard users would lose their place. Hand it to the sidebar toggle, which is always visible.
  useEffect(() => {
    if (!sidebarOpen && document.getElementById(sidebarId)?.contains(document.activeElement)) {
      sidebarToggle.current?.focus()
    }
  }, [sidebarOpen])

  // Only the phase changes the value, so what reads it re-renders then and not on every shell render.
  const phase = sidebar.state === 'open' || sidebar.state === 'closed' ? null : sidebar.state
  const floatingPanel = useMemo<FloatingPanel>(
    () => ({
      phase,
      // The column keeps its width while the panel slides, so its right side is the edge on screen.
      edge: () => document.getElementById(sidebarId)?.firstElementChild?.getBoundingClientRect().right ?? 0
    }),
    [phase]
  )

  return (
    <CommandsProvider>
      <FloatingPanelProvider value={floatingPanel}>
        <div className="relative flex h-full overflow-hidden">
          <TitleBar toggleRef={sidebarToggle} sidebar={sidebar} />
          <Sidebar state={sidebar.state} />
          <main className="relative min-w-0 flex-1">
            {/* Keyed by tab: switching tabs starts a fresh boundary, so a broken page doesn't follow you around. */}
            <ErrorBoundary key={activeTab}>
              <Routes />
            </ErrorBoundary>
          </main>
          <DialogHost />
        </div>
      </FloatingPanelProvider>
    </CommandsProvider>
  )
}
