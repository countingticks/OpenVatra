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
  /**
   * Nothing moves: 250 ms after it was last opened, closed, expanded, shrunk or made room for the sidebar; at once with
   * reduced motion.
   */
  settled: boolean
  /** What it showed when it was closed; null when it wasn't open since the chat came up. */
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
    /** How often it was set in motion, and up to which of those it has come to rest. */
    moves: 0,
    rested: 0,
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
      moves: shown.moves + (same && toggled ? 1 : 0),
      rested: same ? shown.rested : shown.moves,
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
    const timer = setTimeout(() => setShown((now) => ({ ...now, moving: false })), slideMs)
    return () => clearTimeout(timer)
  }, [moving, waiting, open])

  const { moves, rested } = shown
  useEffect(() => {
    if (moves === rested || waiting) return
    const timer = setTimeout(() => setShown((now) => ({ ...now, rested: moves })), slideMs)
    return () => clearTimeout(timer)
  }, [moves, rested, waiting])

  return { waiting, moving, easing: shown.easing, settled: reduced || moves === rested, last: shown.last }
}
