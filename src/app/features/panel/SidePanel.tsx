import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { cn } from '@app/lib/utils'
import { useReducedMotion } from '@app/ui/useReducedMotion'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { selectSidebarOpen, sidebarYieldsSet } from '@app/store/uiSlice'
import { endGlide, startGlide } from './chatGlide'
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
import { panelWidth, sidebarWidth, yieldsSidebar } from './panelWidth'
import { ResizeEdge } from './ResizeEdge'
import { StartPage } from './StartPage'
import { tabId } from './tabNames'
import { TabStrip } from './TabStrip'
import { Toolbar } from './Toolbar'
import { usePanelMotion } from './usePanelMotion'
import { WebFileView } from './WebFileView'

const panelId = 'side-panel'

/** The title bar's Side panel button and the window's three, with their gaps. */
const buttonsWidth = 174

function onWindowResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/**
 * The column to the right of the chat. Closed, it stays with its tab, hidden and inert, until another chat is shown:
 * opening it again needn't lay its file out anew. It stands in a positioned row with <main>: its sheet lies over that
 * row, expanded over all of it, while the column keeps its place, so the chat under it keeps its width. How both move is in styles/globals.css.
 */
export function SidePanel({
  chat,
  toggle
}: {
  /** The chat's id, newChatKey or a project page's key. */
  chat: string
  /** The title bar's button, which gets the focus when what opened the panel is gone. */
  toggle: React.RefObject<HTMLButtonElement | null>
}): React.JSX.Element | null {
  const dispatch = useAppDispatch()
  const panel = useAppSelector((state) => selectChatPanel(state, chat))
  const { open, expanded } = panel
  const wanted = useAppSelector(selectPanelWidth)
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const windowWidth = useSyncExternalStore(onWindowResize, () => window.innerWidth)
  const yields = open && yieldsSidebar(windowWidth)
  // Without the sidebar from the first render on, or the panel would open narrower and grow.
  const room = windowWidth - (sidebarOpen && !yields ? sidebarWidth : 0)
  const width = panelWidth(room, wanted)

  // Before the paint, so no frame has three columns.
  useLayoutEffect(() => {
    if (!yields) return
    dispatch(sidebarYieldsSet(true))
    return () => {
      dispatch(sidebarYieldsSet(false))
    }
  }, [yields, dispatch])

  /** Where each tab of every chat was left, by the tab's id; also while the panel is closed. */
  const scrolls = useRef(new Map<number, KeptScroll>())
  const chats = useAppSelector(selectChatPanels)
  const view = useMemo(
    () => ({ panel, width, room, besideButtons: expanded && !sidebarOpen }),
    [panel, width, room, expanded, sidebarOpen]
  )
  const motion = usePanelMotion({ chat, known: chat in chats, open, expanded, width, sidebarOpen, view })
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
    // Focus that is elsewhere (in the message box, on a button that closed it) stays there. The panel may still be there,
    // sliding away.
    else if (focusLost() || document.getElementById(panelId)?.contains(document.activeElement)) {
      returnFocus(toggle.current)
    }
  }, [chat, open, toggle])

  // Expanding and shrinking wrap a file's text anew in one step; it fades in, so that doesn't show as a jump.
  const reduced = useReducedMotion()
  const wrapped = useRef({ chat, open, expanded })
  useLayoutEffect(() => {
    const was = wrapped.current
    wrapped.current = { chat, open, expanded }
    if (reduced || !open || !was.open || was.chat !== chat || was.expanded === expanded) return
    const content = document.getElementById(contentId)
    if (content?.classList.contains('side-panel-fit')) return
    if (typeof content?.animate === 'function') content.animate({ opacity: [0, 1] }, 200)
  }, [chat, open, expanded, reduced])

  // As it starts to slide, the chat goes with it.
  const section = useRef<HTMLElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const away = open === motion.waiting
  const slid = useRef({ chat, away })
  const roomWidth = (open ? view : motion.last)?.width ?? 0
  useLayoutEffect(() => {
    const was = slid.current
    slid.current = { chat, away }
    if (!section.current || !sheet.current) return
    if (was.chat !== chat || !motion.moving) endGlide(section.current)
    else if (was.away !== away) startGlide(section.current, sheet.current, !away, roomWidth)
  }, [chat, away, motion.moving, roomWidth])

  // Closed, what it showed at the end.
  const shown = open ? view : motion.last
  const tab = shown?.panel.tabs.find((candidate) => candidate.key === shown.panel.active)
  if (!shown || tab === undefined) return null
  const resting = !open && !motion.moving
  const webFile = tab.page?.failure === 'file'
  // Its tab was closed too: nothing to come back to.
  if (resting && !panel.tabs.some(({ id }) => id === tab.id)) return null
  const wide = shown.panel.expanded
  // The sheet's width at rest without its edge (1px). While it opens or closes, what is in it keeps this and is cut off.
  const inner = (wide ? shown.room : shown.width) - 1
  const widthStyle = { '--panel-width': `${shown.width}px` } as React.CSSProperties
  return (
    // Its Esc is a shortcut for the title bar's buttons, not a control of its own.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      ref={section}
      id={panelId}
      aria-label="Side panel"
      inert={!open}
      aria-hidden={!open || undefined}
      data-expanded={wide || undefined}
      data-away={away || undefined}
      data-rest={resting || undefined}
      data-easing={motion.easing || undefined}
      style={widthStyle}
      className="side-panel z-[17] shrink-0"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        // A menu opened from here is drawn elsewhere, and its Esc is its own.
        if (!event.currentTarget.contains(event.target as Node)) return
        event.preventDefault()
        if (expanded) {
          dispatch(panelExpanded({ chat, expanded: false }))
          document.getElementById(expandButtonId)?.focus()
        } else dispatch(panelClosed({ chat }))
      }}
    >
      <div
        ref={sheet}
        style={widthStyle}
        className={cn(
          'side-panel-sheet absolute inset-y-0 flex flex-col border-l bg-background',
          wide && 'border-transparent'
        )}
      >
        {!wide && (
          <ResizeEdge
            value={shown.width}
            min={panelWidth(shown.room, 0)}
            max={panelWidth(shown.room, Infinity)}
            onResize={(next) => dispatch(panelResized(next))}
            onDragging={setResizing}
          />
        )}
        {/* It ends where the title bar's Side panel button and the window's begin, and slides out from behind them. */}
        <div className="shrink-0 bg-background">
          <div className="overflow-clip" style={{ marginRight: buttonsWidth }}>
            <div className="side-panel-fit" style={{ minWidth: inner - buttonsWidth }}>
              <TabStrip chat={chat} panel={shown.panel} besideButtons={shown.besideButtons} />
            </div>
          </div>
        </div>
        {tab.file && (
          <div className="side-panel-fit shrink-0" style={{ minWidth: inner }}>
            {/* Keyed by tab: what it says about an action is that tab's. */}
            <Toolbar key={tab.id} chat={chat} tab={tab} file={tab.file} />
          </div>
        )}
        {tab.page && (
          // Filled, like the row above: the sheet is clear while a page is in its place.
          <div className="side-panel-fit shrink-0 bg-background" style={{ minWidth: inner }}>
            <PageToolbar key={tab.id} chat={chat} tab={tab} page={tab.page} />
          </div>
        )}
        {/* Keyed by tab, so each scrolls on its own. A file's text gets its final width at once, so it wraps once; the
            short start page eases with the sheet, or its centred list would jump. */}
        <div
          key={tab.id}
          id={contentId}
          role="tabpanel"
          aria-labelledby={tabId(tab.key)}
          tabIndex={0}
          // Out of view its blocks are skipped, and the browser would move the text a pixel or two for that.
          style={{ width: inner, overflowAnchor: motion.moving || resting ? 'none' : undefined }}
          onScroll={(event) => {
            // Only a PDF that was taken away scrolls it then.
            if (resting) return
            const { scrollTop, scrollHeight, clientHeight } = event.currentTarget
            // While a file loads again there is nothing to scroll: that isn't where the reader left it.
            if (scrollTop === 0 && scrollHeight <= clientHeight) return
            scrolls.current.set(tab.id, { asked: tab.asked, top: scrollTop })
          }}
          className={cn(
            'relative min-h-0 flex-1 overflow-auto',
            !tab.file && !tab.page && 'side-panel-fit p-3',
            // A container, so a page of a device's size can be fitted to it.
            tab.page && !webFile && 'overflow-hidden [container-type:size]',
            // A page is as wide as the room beside the scroll bar, and as high as that makes it: without a place of its
            // own the bar would come and go without end where only the narrower page fits.
            (tab.file?.pdf || webFile) && '[scrollbar-gutter:stable]'
          )}
        >
          {tab.file ? (
            // Closed, a PDF goes, and with it its worker and canvases; it is read again from the disk.
            !(tab.file.pdf && resting) && (
              <FileView tab={tab} file={tab.file} scrolls={scrolls} sliding={motion.moving} />
            )
          ) : tab.page && webFile ? (
            !resting && (
              <WebFileView
                key={tab.page.url}
                tab={tab}
                page={tab.page}
                scrolls={scrolls}
                sliding={motion.moving}
              />
            )
          ) : tab.page ? (
            tab.page.failure !== null || tab.page.opened === '' ? (
              <PageMessage tab={tab} page={tab.page} />
            ) : (
              !resting && (
                <PageView
                  tab={tab.id}
                  shown={open && motion.settled}
                  expanded={wide}
                  resizing={resizing}
                  viewport={tab.page.viewport}
                />
              )
            )
          ) : (
            <StartPage chat={chat} />
          )}
        </div>
      </div>
    </section>
  )
}
