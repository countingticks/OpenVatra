import { yieldsSidebar } from '@app/features/panel'
import { useWindowWidth } from '@app/lib/useWindowWidth'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { sidebarMin } from '@app/store/sidebarWidth'
import { sidebarResized } from '@app/store/uiSlice'
import { ResizeEdge } from '@app/ui/ResizeEdge'
import { SidebarColumn } from './SidebarColumn'
import type { SidebarState } from './useFloatingSidebar'
import { sidebarId } from './shortcuts'

export function Sidebar({
  state,
  overPanel,
  width,
  maxWidth,
  onResizing
}: {
  state: SidebarState
  /** The side panel covers the whole chat: floating, the sidebar shows over it. */
  overPanel: boolean
  /** The width it is shown at. */
  width: number
  /** The widest a drag can make it. */
  maxWidth: number
  /** Its edge is held or let go; the same function on every render. */
  onResizing: (resizing: boolean) => void
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  // In a window this narrow it lies over the chat: no width to share, no edge.
  const overChat = useWindowWidth((windowWidth) => yieldsSidebar(windowWidth, false))
  return (
    // Closed, it's inert: out of the Tab order and hidden from screen readers, not just invisible. The inner column keeps
    // its width, so opening it needn't lay the chats out again. The floating states keep the panel at width 0 and slide
    // the column over the content (styles/globals.css).
    <div
      id={sidebarId}
      data-state={state}
      inert={state === 'closed' || state === 'leaving'}
      // An inline width beats the classes: the other states have none.
      style={state === 'open' ? { width } : undefined}
      className={cn(
        'sidebar-panel relative w-0 shrink-0 bg-sidebar text-sidebar-foreground data-[state=closed]:overflow-hidden data-[state=open]:overflow-hidden data-[state=open]:border-r data-[state=open]:border-sidebar-border',
        // Beside it the chat would be too narrow: it lies over the chat instead.
        'max-[624px]:data-[state=open]:absolute max-[624px]:data-[state=open]:inset-y-0 max-[624px]:data-[state=open]:left-0',
        overPanel ? 'z-[18]' : 'z-[15]'
      )}
    >
      <div className="sidebar-column h-full" style={{ width }}>
        <SidebarColumn />
      </div>
      {/* Not while it floats: the hand leaving it is what closes it. */}
      {state === 'open' && !overChat && (
        <ResizeEdge
          label="Resize sidebar"
          side="right"
          value={width}
          min={sidebarMin}
          max={maxWidth}
          onResize={(next) => dispatch(sidebarResized(next))}
          onDragging={onResizing}
          onReset={() => dispatch(sidebarResized(null))}
        />
      )}
    </div>
  )
}
