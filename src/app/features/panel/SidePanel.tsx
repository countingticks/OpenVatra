import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { cn } from '@app/lib/utils'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { selectSidebarOpen, sidebarYieldsSet } from '@app/store/uiSlice'
import { FileView, type KeptScroll } from './FileView'
import { contentId, expandButtonId, focusContent, focusLost, returnFocus } from './panelFocus'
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

const panelId = 'side-panel'

function onWindowResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/**
 * The column to the right of the chat, there while the chat's panel is open and until it has slid away. It stands in a
 * positioned row with <main>: its sheet lies over that row, expanded over all of it, while the column keeps its place, so
 * the chat under it keeps its width. How both move is in styles/globals.css.
 */
export function SidePanel({
  chat,
  toggle
}: {
  /** The chat's id or newChatKey. */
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

  // While it leaves, what it showed at the end.
  const shown = open ? view : motion.last
  const tab = shown?.panel.tabs.find((candidate) => candidate.key === shown.panel.active)
  if (!shown || tab === undefined) return null
  const wide = shown.panel.expanded
  return (
    // Its Esc is a shortcut for the title bar's buttons, not a control of its own.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      id={panelId}
      aria-label="Side panel"
      inert={!open}
      aria-hidden={!open || undefined}
      data-expanded={wide || undefined}
      data-entering={motion.entering || undefined}
      data-leaving={!open || undefined}
      data-still={motion.still || undefined}
      data-easing={motion.easing || undefined}
      style={{ '--panel-width': `${shown.width}px` } as React.CSSProperties}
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
          />
        )}
        <TabStrip chat={chat} panel={shown.panel} besideButtons={shown.besideButtons} />
        {tab.file && <Toolbar chat={chat} tab={tab} file={tab.file} />}
        {/* Keyed by tab, so each scrolls on its own. Its width is the final one also while the sheet moves (1px is the
            sheet's edge), so the text wraps once. */}
        <div
          key={tab.id}
          id={contentId}
          role="tabpanel"
          aria-labelledby={tabId(tab.key)}
          tabIndex={0}
          style={{ width: (wide ? shown.room : shown.width) - 1 }}
          onScroll={(event) => {
            scrolls.current.set(tab.id, { asked: tab.asked, top: event.currentTarget.scrollTop })
          }}
          className="relative min-h-0 flex-1 overflow-auto p-3 outline-hidden focus-visible:inset-ring-2 focus-visible:inset-ring-ring"
        >
          {tab.file ? <FileView tab={tab} file={tab.file} scrolls={scrolls} /> : <StartPage chat={chat} />}
        </div>
      </div>
    </section>
  )
}
