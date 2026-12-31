import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@app/lib/utils'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { ErrorBoundary } from '@app/ui/ErrorBoundary'
import { ResizeEdge } from '@app/ui/ResizeEdge'
import { useWindowWidth } from '@app/lib/useWindowWidth'
import { selectSidebarOpen } from '@app/store/uiSlice'
import { FileView, type KeptScroll } from './FileView'
import { contentId, expandButtonId, focusContent, focusLost, returnFocus } from './panelFocus'
import { PageMessage } from './PageMessage'
import { PageToolbar } from './PageToolbar'
import { PageView } from './PageView'
import {
  panelClosed,
  panelExpanded,
  panelResized,
  selectChatPanel,
  selectChatPanels,
  selectPanelWidth
} from './panelSlice'
import { panelAlone, panelWidth, yieldsSidebar } from './panelWidth'
import { StartPage } from './StartPage'
import { tabId } from './tabNames'
import { TabError } from './TabError'
import { TabStrip } from './TabStrip'
import { Toolbar } from './Toolbar'
import { WebFileView } from './WebFileView'

const panelId = 'side-panel'

/** The title bar's Side panel button and the window's three, with the gap between them. */
const buttonsWidth = 172

/**
 * The column to the right of the chat. Closed, it stays with its tab, hidden and inert, until another chat is shown:
 * opening it again needn't lay its file out anew. It stands in a positioned row with <main>: its sheet lies over that
 * row, expanded over all of it, while the column keeps its place, so the chat under it keeps its width. Where both are is
 * in styles/globals.css.
 */
export function SidePanel({
  chat,
  toggle,
  besideRing,
  sidebarWidth,
  sidebarResizing
}: {
  /** The chat's id, newChatKey or a project page's key. */
  chat: string
  /** The title bar's button, which gets the focus when what opened the panel is gone. */
  toggle: React.RefObject<HTMLButtonElement | null>
  /** The title bar has the download ring too. */
  besideRing: boolean
  /** The width the sidebar is shown at. */
  sidebarWidth: number
  /** The sidebar's edge is held. */
  sidebarResizing: boolean
}): React.JSX.Element | null {
  const dispatch = useAppDispatch()
  const panel = useAppSelector((state) => selectChatPanel(state, chat))
  const { open } = panel
  const wanted = useAppSelector(selectPanelWidth)
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const windowWidth = useWindowWidth((width) => width)
  const alone = panelAlone(windowWidth)
  // Where it has the window to itself it is expanded, whatever the chat's panel says for a wider one.
  const expanded = panel.expanded || alone
  const yields = open && yieldsSidebar(windowWidth, open)
  const sidebarYields = useAppSelector((state) => state.ui.sidebarYields)
  // Without the sidebar from the first render on, or the panel would open narrower and grow.
  const room = windowWidth - (sidebarOpen && !yields ? sidebarWidth : 0)
  const width = panelWidth(room, wanted)

  /** Where each tab of every chat was left, by the tab's id; also while the panel is closed. */
  const scrolls = useRef(new Map<number, KeptScroll>())
  const chats = useAppSelector(selectChatPanels)
  const view = useMemo(
    () => ({ chat, panel, width, room, wide: expanded, besideButtons: expanded && !sidebarOpen }),
    [chat, panel, width, room, expanded, sidebarOpen]
  )
  /** What it showed last, at that width: closed, it still holds that. Gone with its chat. */
  const [last, setLast] = useState(open ? view : null)
  const shown = open ? view : last?.chat === chat && chat in chats ? last : null
  if (last !== shown) setLast(shown)
  useEffect(() => {
    const ids = new Set(Object.values(chats).flatMap(({ tabs }) => tabs.map(({ id }) => id)))
    for (const id of scrolls.current.keys()) if (!ids.has(id)) scrolls.current.delete(id)
  }, [chats])

  /** Its edge is held. */
  const [resizing, setResizing] = useState(false)

  const before = useRef({ chat, open })
  useLayoutEffect(() => {
    const was = before.current
    before.current = { chat, open }
    if (was.chat !== chat || was.open === open) return
    if (open) focusContent()
    // Focus that is elsewhere (in the message box, on a button that closed it) stays there. Closed, the panel is still
    // there with what it holds.
    else if (focusLost() || document.getElementById(panelId)?.contains(document.activeElement)) {
      returnFocus(toggle.current)
    }
  }, [chat, open, toggle])

  const tab = shown?.panel.tabs.find((candidate) => candidate.key === shown.panel.active)
  if (!shown || tab === undefined) return null
  const webFile = tab.page?.failure === 'file'
  // Its tab was closed too: nothing to come back to.
  if (!open && !panel.tabs.some(({ id }) => id === tab.id)) return null
  const { wide } = shown
  const widthStyle = { '--panel-width': `${shown.width}px` } as React.CSSProperties
  return (
    // Its Esc is a shortcut for the title bar's buttons, not a control of its own.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      id={panelId}
      aria-label="Side panel"
      inert={!open}
      aria-hidden={!open || undefined}
      data-expanded={wide || undefined}
      data-rest={!open || undefined}
      style={widthStyle}
      className="side-panel z-[17] shrink-0"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        // A menu opened from here is drawn elsewhere, and its Esc is its own.
        if (!event.currentTarget.contains(event.target as Node)) return
        event.preventDefault()
        if (panel.expanded && !alone) {
          dispatch(panelExpanded({ chat, expanded: false }))
          document.getElementById(expandButtonId)?.focus()
        } else dispatch(panelClosed({ chat }))
      }}
    >
      <div
        style={widthStyle}
        className={cn(
          'side-panel-sheet absolute inset-y-0 flex flex-col border-l bg-background',
          wide && 'border-transparent'
        )}
      >
        {!wide && (
          <ResizeEdge
            label="Resize side panel"
            side="left"
            value={shown.width}
            min={panelWidth(shown.room, 0)}
            max={panelWidth(shown.room, Infinity)}
            onResize={(next) => dispatch(panelResized(next))}
            onDragging={setResizing}
          />
        )}
        {/* It ends where the title bar's Side panel button and the window's begin. */}
        <div className="shrink-0 bg-background">
          <div style={{ marginRight: buttonsWidth }}>
            <TabStrip
              chat={chat}
              panel={shown.panel}
              alone={alone}
              besideButtons={shown.besideButtons}
              besideRing={besideRing}
            />
          </div>
        </div>
        {/* Another tab, another chat, another passage and opening the panel again each try once more. */}
        <ErrorBoundary place={`${tab.id} ${tab.asked} ${open}`} fallback={<TabError chat={chat} tab={tab} />}>
          {tab.file && (
            <div className="shrink-0">
              {/* Keyed by tab: what it says about an action is that tab's. */}
              <Toolbar key={tab.id} chat={chat} tab={tab} file={tab.file} />
            </div>
          )}
          {tab.page && (
            // Filled, like the row above: the sheet is clear while a page is in its place.
            <div className="shrink-0 bg-background">
              <PageToolbar key={tab.id} chat={chat} tab={tab} page={tab.page} />
            </div>
          )}
          {/* Keyed by tab, so each scrolls on its own. No width of its own: the browser keeps the reader's place in a file
            (scroll anchoring) only while nothing from the text up to what scrolls has its `width` changed. */}
          <div
            key={tab.id}
            id={contentId}
            role="tabpanel"
            aria-labelledby={tabId(tab.key)}
            tabIndex={0}
            // Out of view its blocks are skipped, and the browser would move the text a pixel or two for that.
            style={{ overflowAnchor: open ? undefined : 'none' }}
            onScroll={(event) => {
              // Only a PDF that was taken away scrolls it then.
              if (!open) return
              const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
              // While a file loads again there is nothing to scroll: that isn't where the reader left it.
              if (scrollTop === 0 && scrollHeight <= clientHeight) return
              scrolls.current.set(tab.id, { asked: tab.asked, top: scrollTop })
            }}
            className={cn(
              'relative min-h-0 flex-1 overflow-auto',
              !tab.file && !tab.page && 'p-3',
              // A container, so a page of a device's size can be fitted to it.
              tab.page && !webFile && 'overflow-hidden [container-type:size]',
              // A page is as wide as the room beside the scroll bar, and as high as that makes it: without a place of its
              // own the bar would come and go without end where only the narrower page fits.
              (tab.file?.pdf || webFile) && '[scrollbar-gutter:stable]'
            )}
          >
            {tab.file ? (
              // Closed, a PDF goes, and with it its worker and canvases; it is read again from the disk.
              (open || !tab.file.pdf) && <FileView tab={tab} file={tab.file} scrolls={scrolls} />
            ) : tab.page && webFile ? (
              open && <WebFileView key={tab.page.url} tab={tab} page={tab.page} scrolls={scrolls} />
            ) : tab.page ? (
              tab.page.failure !== null || tab.page.opened === '' ? (
                <PageMessage tab={tab} page={tab.page} />
              ) : (
                open && (
                  <PageView
                    tab={tab.id}
                    // Between two commits: the sidebar yields or comes back only in the next.
                    held={yields !== sidebarYields}
                    expanded={wide}
                    // A web page is drawn above the app and would take the mouse from either drag.
                    resizing={resizing || sidebarResizing}
                    viewport={tab.page.viewport}
                  />
                )
              )
            ) : (
              <StartPage chat={chat} />
            )}
          </div>
        </ErrorBoundary>
      </div>
    </section>
  )
}
