import { useEffect, useLayoutEffect, type RefObject } from 'react'
import type { PanelPlace } from './panelSlice'

/** What every view of a file's text takes. */
export interface FileViewProps {
  text: string
  /** The passage to mark and scroll to. */
  place: PanelPlace | null
  /** Changes each time the place is asked for: it scrolls there again. */
  asked: number
}

/** The place as a stretch of the text; null when there is none in it. */
export function stretchOf(text: string, place: PanelPlace | null): { from: number; to: number } | null {
  if (place === null) return null
  const { at: from, len } = place
  const to = from + len
  return from >= 0 && from < to && to <= text.length ? { from, to } : null
}

/** The tab's content, which the views scroll in. */
const scrollerOf = (element: Element | null): HTMLElement | null =>
  element?.closest<HTMLElement>('[role="tabpanel"]') ?? null

/** How far down the scrolled content an element starts. Table cells, among others, are an offsetParent of their own. */
function topIn(scroller: HTMLElement, element: HTMLElement): number {
  let top = 0
  let at: Element | null = element
  while (at instanceof HTMLElement && at !== scroller) {
    top += at.offsetTop
    at = at.offsetParent
  }
  return top
}

/** Keeps the first `<mark>` under `root` in view: scrolls to it each time it is asked for, and holds it on a new width. */
export function usePlaceInView(
  root: RefObject<HTMLElement | null>,
  place: PanelPlace | null,
  asked: number
): void {
  const at = place?.at
  const len = place?.len

  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current)
    if (!scroller) return
    const mark = root.current?.querySelector('mark')
    // Set, not animated: the reader asked for this place.
    scroller.scrollTop = mark ? topIn(scroller, mark) - scroller.clientHeight / 3 : 0
    scroller.scrollLeft = 0
  }, [root, asked, at, len])

  // Another width wraps the text anew: a passage that was in view stays where it was.
  useEffect(() => {
    const scroller = scrollerOf(root.current)
    if (!scroller || typeof ResizeObserver === 'undefined') return
    const passageTop = (): number | null => {
      const mark = root.current?.querySelector('mark')
      return mark ? topIn(scroller, mark) : null
    }
    let width = scroller.clientWidth
    let below: number | null = null
    const note = (): void => {
      const top = passageTop()
      below = top === null ? null : top - scroller.scrollTop
    }
    note()
    const observer = new ResizeObserver(() => {
      if (scroller.clientWidth === width) return
      width = scroller.clientWidth
      const top = passageTop()
      if (top !== null && below !== null && below >= 0 && below < scroller.clientHeight) {
        scroller.scrollTop = top - below
      }
    })
    observer.observe(scroller)
    scroller.addEventListener('scroll', note)
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', note)
    }
  }, [root, at, len])
}
