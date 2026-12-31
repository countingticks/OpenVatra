import { useEffect, useMemo, useRef, useState } from 'react'
import { CoreBanner } from './CoreBanner'
import { DialogHost } from './DialogHost'
import { ErrorBoundary } from '@app/ui/ErrorBoundary'
import { MessageRegion } from '@app/ui/MessageRegion'
import { cn } from '@app/lib/utils'
import { Sidebar } from './Sidebar'
import { Routes } from './Routes'
import { TitleBar } from './TitleBar'
import { useAppShortcuts } from './useAppShortcuts'
import { useApplyMotion } from './useApplyMotion'
import { useFloatingSidebar } from './useFloatingSidebar'
import { usePanelChat } from './usePanelChat'
import { useSidebarYields } from './useSidebarYields'
import { useSidebarShortcut } from './useSidebarShortcut'
import { useSidePanelShortcut } from './useSidePanelShortcut'
import { useZoomMessage } from './useZoomMessage'
import { useDownloadsRunning } from '@app/features/models'
import { panelAlone, selectChatPanel, sidebarWidth, SidePanel } from '@app/features/panel'
import { useWindowWidth } from '@app/lib/useWindowWidth'
import { useAppSelector } from '@app/store/hooks'
import { sidebarMax } from '@app/store/sidebarWidth'
import { selectRoute, selectSidebarOpen, selectSidebarWidth } from '@app/store/uiSlice'
import { sidebarId } from './shortcuts'
import { CommandsProvider } from '@app/ui/commands'
import { FloatingPanelProvider, type FloatingPanel } from '@app/ui/floatingPanel'

export function Shell(): React.JSX.Element {
  useSidebarShortcut()
  useAppShortcuts()
  useApplyMotion()
  useZoomMessage()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const route = useAppSelector(selectRoute)
  const sidebarToggle = useRef<HTMLButtonElement>(null)
  const panelChat = usePanelChat()
  useSidePanelShortcut(panelChat)
  const panelToggle = useRef<HTMLButtonElement>(null)
  const besideRing = useDownloadsRunning()
  const panel = useAppSelector((state) => (panelChat === null ? null : selectChatPanel(state, panelChat)))
  const alone = useWindowWidth(panelAlone)
  const panelOpen = panel?.open === true
  const wantedWidth = useAppSelector(selectSidebarWidth)
  const width = useWindowWidth((windowWidth) => sidebarWidth(windowWidth, panelOpen, wantedWidth))
  const sidebar = useFloatingSidebar(sidebarToggle, width)
  const maxWidth = useWindowWidth((windowWidth) => sidebarWidth(windowWidth, panelOpen, sidebarMax))
  /** The sidebar's edge is held. */
  const [sidebarResizing, setSidebarResizing] = useState(false)
  // It covers the chat.
  const expanded = panelOpen && (panel.expanded || alone)
  useSidebarYields(panelOpen, route)

  // Ctrl+B can hide the sidebar while focus is in it; focus would then fall back to the page and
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
        <div className="flex h-full flex-col">
          {/* Clipped, not hidden: the closed side panel and the leaving sidebar reach outside, and an element scrolled into
              view there must not scroll the whole app. */}
          <div className="relative flex min-h-0 flex-1 overflow-clip">
            <TitleBar
              toggleRef={sidebarToggle}
              sidebar={sidebar}
              panelChat={panelChat}
              panelToggleRef={panelToggle}
              sidebarWidth={width}
            />
            <Sidebar
              state={sidebar.state}
              overPanel={expanded}
              width={width}
              maxWidth={maxWidth}
              onResizing={setSidebarResizing}
            />
            {/* The row an expanded side panel covers. No z-index: Ember, dragged away, shows over the sidebar. */}
            <div className="relative flex min-w-0 flex-1">
              {/* Expanded, the messages stand over the panel's rows: not positioned, it leaves them to the row. */}
              <div className={cn('min-w-0 flex-1', !expanded && 'relative')}>
                <main inert={expanded} className="relative h-full">
                  {/* A page that failed is tried again once the window goes elsewhere, so it doesn't follow you around. */}
                  <ErrorBoundary place={route}>
                    <Routes />
                  </ErrorBoundary>
                </main>
                <MessageRegion expanded={expanded} />
              </div>
              {panelChat !== null && (
                <SidePanel
                  chat={panelChat}
                  toggle={panelToggle}
                  besideRing={besideRing}
                  sidebarWidth={width}
                  sidebarResizing={sidebarResizing}
                />
              )}
            </div>
            <DialogHost />
          </div>
          <CoreBanner />
        </div>
      </FloatingPanelProvider>
    </CommandsProvider>
  )
}
