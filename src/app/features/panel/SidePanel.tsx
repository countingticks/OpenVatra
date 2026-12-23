import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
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

function onWindowResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/**
 * The column to the right of the chat, there while the chat's panel is open. It stands in a positioned row with <main>:
 * expanded, its content lies over that whole row while the column keeps its place, so the chat under it keeps its width.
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
  const room = windowWidth - (sidebarOpen ? sidebarWidth : 0)
  const width = panelWidth(room, wanted)

  // It slides in only where it opens: not when another chat comes with its panel open.
  const [shown, setShown] = useState({ chat, open, entering: false })
  if (shown.chat !== chat || shown.open !== open) {
    setShown({ chat, open, entering: open && shown.chat === chat })
  }

  // Before the paint, so no frame has three columns.
  const yields = open && yieldsSidebar(windowWidth)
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
    // Focus that is elsewhere (in the message box, on a button that closed it) stays there.
    else if (focusLost()) returnFocus(toggle.current)
  }, [chat, open, toggle])

  const tab = panel.tabs.find((candidate) => candidate.key === panel.active)
  if (!open || tab === undefined) return null
  return (
    // Its Esc is a shortcut for the title bar's buttons, not a control of its own.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      id="side-panel"
      aria-label="Side panel"
      data-entering={shown.entering || undefined}
      style={{ width }}
      className={cn('side-panel z-[17] shrink-0', !expanded && 'relative overflow-hidden')}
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
        style={expanded ? undefined : { width }}
        className={cn(
          'absolute inset-y-0 left-0 flex flex-col bg-background',
          expanded ? 'right-0' : 'border-l'
        )}
      >
        {!expanded && (
          <ResizeEdge
            value={width}
            min={panelWidth(room, 0)}
            max={panelWidth(room, Infinity)}
            onResize={(next) => dispatch(panelResized(next))}
          />
        )}
        <TabStrip chat={chat} panel={panel} besideButtons={expanded && !sidebarOpen} />
        {tab.file && <Toolbar chat={chat} tab={tab} file={tab.file} />}
        {/* Keyed by tab, so each scrolls on its own. */}
        <div
          key={tab.id}
          id={contentId}
          role="tabpanel"
          aria-labelledby={tabId(tab.key)}
          tabIndex={0}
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
