import { memo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Maximize2, Minimize2, Plus, VolumeX, X } from 'lucide-react'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { Hint } from '@app/ui/Hint'
import { iconButton } from '@app/ui/iconButton'
import { contentId, expandButtonId, focusLost } from './panelFocus'
import { panelExpanded, tabAdded, tabClosed, tabSelected, type ChatPanel } from './panelSlice'
import { tabId, tabName } from './tabNames'
import { useStripScroll } from './useStripScroll'

/** The panel's tabs, on the title bar's row. The free space beside them still drags the window. */
export const TabStrip = memo(function TabStrip({
  chat,
  panel,
  alone,
  besideButtons,
  besideRing
}: {
  chat: string
  panel: ChatPanel
  /** The panel has the window to itself: nothing to expand or shrink. */
  alone: boolean
  /** It starts at the window's left edge, where the title bar's buttons are. */
  besideButtons: boolean
  /** One of those is the download ring. */
  besideRing: boolean
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const { tabs, active, expanded } = panel
  const resize = expanded ? 'Shrink side panel' : 'Expand side panel'
  const { list, thumb, onScroll, drag } = useStripScroll(active, tabs)
  const grabbed = useRef({ x: 0, from: 0 })
  const [dragging, setDragging] = useState(false)

  const select = (key: string): void => {
    dispatch(tabSelected({ chat, key }))
  }
  const close = (key: string): void => {
    flushSync(() => dispatch(tabClosed({ chat, key })))
    // It was on the closed tab. When that was the last one, the panel gave it back already.
    if (focusLost()) list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
  }

  const onTabKey = (event: React.KeyboardEvent, index: number): void => {
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return
    if (event.key === 'Delete') {
      event.preventDefault()
      close(tabs[index].key)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]
      select(next.key)
      document.getElementById(tabId(next.key))?.focus({ preventScroll: true })
    }
  }

  return (
    // The panel's edge takes 1px on the left.
    <div
      data-beside-buttons={besideButtons || undefined}
      data-beside-ring={(besideButtons && besideRing) || undefined}
      className="flex h-10 shrink-0 items-center gap-0.5 pl-2 data-beside-buttons:pl-[149px] data-beside-buttons:data-beside-ring:pl-[195px] max-[624px]:data-beside-buttons:pl-[81px] max-[624px]:data-beside-buttons:data-beside-ring:pl-[127px]"
    >
      <div className="group/strip relative flex h-10 min-w-0 items-center [-webkit-app-region:no-drag]">
        <div
          ref={list}
          role="tablist"
          aria-label="Open in the side panel"
          onScroll={onScroll}
          className="flex min-w-0 flex-1 gap-0.5 overflow-x-auto [scrollbar-width:none]"
        >
          {tabs.map((tab, index) => {
            const name = tabName(tab)
            const selected = tab.key === active
            const muted = tab.page?.muted === true
            return (
              <div
                key={tab.key}
                role="presentation"
                // The middle button would start scrolling the row instead.
                onMouseDown={(event) => {
                  if (event.button === 1) event.preventDefault()
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) close(tab.key)
                }}
                className={cn(
                  'flex h-7 max-w-[116px] shrink-0 items-center rounded-lg text-[13px] has-[[role=tab]:focus-visible]:bg-focus-fill has-[[role=tab]:focus-visible]:text-foreground',
                  selected ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent/60'
                )}
              >
                {muted && <VolumeX role="img" aria-label="Muted" className="ml-[9px] size-3 shrink-0" />}
                <button
                  type="button"
                  role="tab"
                  id={tabId(tab.key)}
                  title={name}
                  aria-selected={selected}
                  aria-controls={selected ? contentId : undefined}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => select(tab.key)}
                  onKeyDown={(event) => onTabKey(event, index)}
                  className={cn(
                    'h-7 min-w-0 flex-1 rounded-lg pr-0.5 outline-hidden',
                    muted ? 'pl-1' : 'pl-[9px]'
                  )}
                >
                  <span className="block fade-cut">{name}</span>
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={`Close ${name}`}
                  onClick={() => close(tab.key)}
                  className="mr-1 grid size-[18px] shrink-0 place-items-center rounded-md outline-hidden hover:bg-foreground/10"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </div>
            )
          })}
        </div>
        {/* What takes the mouse is taller than the line. Hidden until useStripScroll finds that the tabs don't fit. */}
        <div
          ref={thumb}
          hidden
          aria-hidden
          onPointerDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            grabbed.current = { x: event.clientX, from: list.current?.scrollLeft ?? 0 }
            setDragging(true)
          }}
          onPointerMove={(event) => {
            if (dragging) drag(grabbed.current.from, event.clientX - grabbed.current.x)
          }}
          onLostPointerCapture={() => setDragging(false)}
          className="group/thumb absolute bottom-0 left-0 h-[7px] touch-none py-0.5"
        >
          <div
            className={cn(
              'h-[3px] rounded-full bg-foreground opacity-20 transition-opacity duration-150 group-hover/strip:opacity-35 group-hover/thumb:opacity-55!',
              dragging && 'opacity-55!'
            )}
          />
        </div>
      </div>
      <Hint label="New tab" side="bottom">
        <button
          type="button"
          aria-label="New tab"
          onClick={() => dispatch(tabAdded({ chat }))}
          className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground outline-hidden [-webkit-app-region:no-drag] hover:bg-foreground/10 focus-visible:bg-focus-fill focus-visible:text-foreground"
        >
          <Plus aria-hidden className="size-4" />
        </button>
      </Hint>
      {!alone && (
        <Hint label={resize} side="bottom">
          <button
            id={expandButtonId}
            type="button"
            aria-label={resize}
            onClick={() => dispatch(panelExpanded({ chat, expanded: !expanded }))}
            className={cn(iconButton, 'ml-auto shrink-0')}
          >
            {expanded ? (
              <Minimize2 aria-hidden className="size-4" />
            ) : (
              <Maximize2 aria-hidden className="size-4" />
            )}
          </button>
        </Hint>
      )}
    </div>
  )
})
