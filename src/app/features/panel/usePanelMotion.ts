// When the side panel moves, and what it shows while it slides away. The motion itself is in styles/globals.css.
import { useEffect, useState } from 'react'
import { useReducedMotion } from '@app/ui/useReducedMotion'

/** The slide in styles/globals.css (200ms), and a little more: it starts a frame after the panel is told to leave. */
const leaveMs = 250

interface PanelMotion<View> {
  /** It opened, rather than coming with its chat or tab. */
  entering: boolean
  /** It jumps to its place: another chat's panel took over. */
  still: boolean
  /** Its left side glides to its new place: it expands, shrinks or makes room for the sidebar. */
  easing: boolean
  /** What it showed when it was closed, until it has slid away; null when nothing leaves. */
  last: View | null
}

export function usePanelMotion<View>({
  chat,
  known,
  open,
  expanded,
  width,
  sidebarOpen,
  view
}: {
  chat: string
  /** The chat has a panel; a deleted one's goes without motion. */
  known: boolean
  open: boolean
  expanded: boolean
  width: number
  sidebarOpen: boolean
  /** What to keep showing after a close; the same object until it changes. */
  view: View
}): PanelMotion<View> {
  const reduced = useReducedMotion()
  const [shown, setShown] = useState({
    chat,
    open,
    expanded,
    width,
    sidebarOpen,
    entering: false,
    still: true,
    easing: false,
    last: open ? view : null
  })
  const same = shown.chat === chat
  const toggled = shown.expanded !== expanded || shown.sidebarOpen !== sidebarOpen
  const changed = shown.open !== open || toggled
  const resized = shown.width !== width
  if (
    !same ||
    changed ||
    resized ||
    (open && shown.last !== view) ||
    (!open && shown.last && (reduced || !known))
  ) {
    setShown({
      chat,
      open,
      expanded,
      width,
      sidebarOpen,
      entering: same && open && (shown.entering || !shown.open),
      still: same ? shown.still && !changed : true,
      // Dragging the edge or resizing the window ends it: those follow the mouse.
      easing: same && (toggled || (shown.easing && !resized)),
      last: open ? view : same && known && !reduced ? shown.last : null
    })
  }

  const leaving = !open && shown.last !== null
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setShown((now) => ({ ...now, last: null })), leaveMs)
    return () => clearTimeout(timer)
  }, [leaving])

  return { entering: shown.entering, still: shown.still, easing: shown.easing, last: shown.last }
}
