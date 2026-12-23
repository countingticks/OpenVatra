// When the side panel moves, and what it shows while it slides away. The motion itself is in styles/globals.css.
import { useEffect, useState } from 'react'
import { useReducedMotion } from '@app/ui/useReducedMotion'

/** The slide in styles/globals.css (200ms), and a little more: it starts a frame after the panel is told to move. */
const slideMs = 250
/** A window that isn't drawn has no frames to wait for. */
const noFrameMs = 100

interface PanelMotion<View> {
  /** It was opened or closed and is still where it was: it is drawn first, or the slide would skip ahead. */
  waiting: boolean
  /** From being opened or closed until it is in its new place. */
  moving: boolean
  /** It eases to its new place: it opens, closes, expands, shrinks or makes room for the sidebar. */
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
    waiting: false,
    moving: false,
    easing: false,
    last: open ? view : null
  })
  const same = shown.chat === chat
  const slides = same && shown.open !== open && !reduced && (open || known)
  const toggled = shown.open !== open || shown.expanded !== expanded || shown.sidebarOpen !== sidebarOpen
  const resized = shown.width !== width
  if (
    !same ||
    toggled ||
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
      // Turned back halfway, it goes on from there at once.
      waiting: slides ? !shown.moving : same && shown.waiting,
      moving: slides || (same && shown.moving && !reduced),
      // Dragging the edge or resizing the window ends it: those follow the mouse. Another chat's panel is simply there.
      easing: same && (toggled || (shown.easing && !resized)),
      last: open ? view : same && known && !reduced ? shown.last : null
    })
  }

  const { waiting, moving } = shown
  useEffect(() => {
    if (!waiting) return
    const go = (): void => setShown((now) => ({ ...now, waiting: false }))
    // The second frame comes after the first was drawn.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(go)
    })
    const timer = setTimeout(go, noFrameMs)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [waiting])

  useEffect(() => {
    if (!moving || waiting) return
    const timer = setTimeout(
      () => setShown((now) => ({ ...now, moving: false, last: now.open ? now.last : null })),
      slideMs
    )
    return () => clearTimeout(timer)
  }, [moving, waiting, open])

  return { waiting, moving, easing: shown.easing, last: shown.last }
}
