import { useEffect, useMemo, useRef } from 'react'
import { DialogHost } from './DialogHost'
import { ErrorBoundary } from './ErrorBoundary'
import { Sidebar } from './Sidebar'
import { Routes } from './Routes'
import { SlideRow } from './SlideRow'
import { TitleBar } from './TitleBar'
import { useAppShortcuts } from './useAppShortcuts'
import { useApplyMotion } from './useApplyMotion'
import { useFloatingSidebar } from './useFloatingSidebar'
import { usePanelChat } from './usePanelChat'
import { useSidebarShortcut } from './useSidebarShortcut'
import { useSidePanelShortcut } from './useSidePanelShortcut'
import { useTabShortcuts } from './useTabShortcuts'
import { selectChatPanel, SidePanel } from '@app/features/panel'
import { useAppSelector } from '@app/store/hooks'
import { selectActiveTab, selectSidebarOpen } from '@app/store/uiSlice'
import { sidebarId } from './tabs'
import { CommandsProvider } from '@app/ui/commands'
import { FloatingPanelProvider, type FloatingPanel } from '@app/ui/floatingPanel'
import { useReducedMotion } from '@app/ui/useReducedMotion'

export function Shell(): React.JSX.Element {
  useTabShortcuts()
  useSidebarShortcut()
  useAppShortcuts()
  useApplyMotion()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const activeTab = useAppSelector(selectActiveTab)
  const sidebarToggle = useRef<HTMLButtonElement>(null)
  const sidebar = useFloatingSidebar(sidebarToggle)
  const panelChat = usePanelChat()
  useSidePanelShortcut(panelChat)
  const panelToggle = useRef<HTMLButtonElement>(null)
  const expanded = useAppSelector((state) => panelChat !== null && selectChatPanel(state, panelChat).expanded)
  const panelOpen = useAppSelector((state) => panelChat !== null && selectChatPanel(state, panelChat).open)
  const reduced = useReducedMotion()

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
      // The column slides, the panel around it only keeps its room: the column's right side is the edge on screen.
      edge: () => document.getElementById(sidebarId)?.firstElementChild?.getBoundingClientRect().right ?? 0
    }),
    [phase]
  )

  return (
    <CommandsProvider>
      <FloatingPanelProvider value={floatingPanel}>
        {/* Clipped, not hidden: a tab scrolled into view while its panel slides in must not scroll the whole app. */}
        <div className="relative flex h-full overflow-clip">
          <TitleBar
            toggleRef={sidebarToggle}
            sidebar={sidebar}
            panelChat={panelChat}
            panelToggleRef={panelToggle}
          />
          <Sidebar state={sidebar.state} overPanel={expanded} />
          {/* The row an expanded side panel covers. No z-index: Ember, dragged away, shows over the sidebar. */}
          <SlideRow
            place={`${sidebarOpen} ${panelOpen}`}
            page={`${activeTab} ${panelChat}`}
            still={reduced}
            className="relative flex min-w-0 flex-1"
          >
            <main inert={expanded} data-slide="center" className="relative min-w-0 flex-1">
              {/* Keyed by tab: switching tabs starts a fresh boundary, so a broken page doesn't follow you around. */}
              <ErrorBoundary key={activeTab}>
                <Routes />
              </ErrorBoundary>
            </main>
            {panelChat !== null && <SidePanel chat={panelChat} toggle={panelToggle} />}
          </SlideRow>
          <DialogHost />
        </div>
      </FloatingPanelProvider>
    </CommandsProvider>
  )
}
