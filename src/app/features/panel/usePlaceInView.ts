import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { PanelPlace } from './panelSlice'

/** What every view of a file's text takes. */
export interface FileViewProps {
  text: string
  /** The passage to scroll to. */
  place: PanelPlace | null
  /** Changes each time the place is asked for: it scrolls there again. */
  asked: number
  /** How large the view is drawn, by what it stands in; 1 when left out. */
  zoom?: number
}

/** The place as a stretch of the text; null when there is none in it. */
export function stretchOf(text: string, place: PanelPlace | null): { from: number; to: number } | null {
  if (place === null) return null
  const { at: from, len } = place
  const to = from + len
  return from >= 0 && from < to && to <= text.length ? { from, to } : null
}

/** The tab's content, which the views scroll in. */
export const scrollerOf = (element: Element | null): HTMLElement | null =>
  element?.closest<HTMLElement>('[role="tabpanel"]') ?? null

/**
 * How far down the scrolled content the place under `root` starts, or null without one. Table cells and what is
 * zoomed, among others, are an offsetParent of their own, and an offset is in the element's own zoomed pixels.
 */
function placeTop(scroller: HTMLElement, root: HTMLElement | null): number | null {
  let at: Element | null = root?.querySelector('[data-place]') ?? null
  if (at === null) return null
  let top = 0
  while (at instanceof HTMLElement && at !== scroller) {
    // Not in jsdom.
    const zoom = (at as Partial<Pick<Element, 'currentCSSZoom'>>).currentCSSZoom ?? 1
    top += at.offsetTop * zoom
    at = at.offsetParent
  }
  return top
}

/**
 * Keeps the first `data-place` under `root` in view: scrolls to it each time it is asked for, and holds it when another
 * width or zoom moves it.
 */
export function usePlaceInView(
  root: RefObject<HTMLElement | null>,
  place: PanelPlace | null,
  asked: number,
  zoom = 1
): void {
  const at = place?.at
  const len = place?.len
  /** The last scroll, and how far below the view's top the place was then. */
  const seen = useRef<{ top: number; below: number | null }>({ top: 0, below: null })
  const zoomed = useRef(zoom)

  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current)
    if (!scroller) return
    const top = placeTop(scroller, root.current)
    // Set, not animated: the reader asked for this place.
    scroller.scrollTop = top === null ? 0 : top - scroller.clientHeight / 3
    scroller.scrollLeft = 0
  }, [root, asked, at, len])

  // A passage that was in view stays where it was; without one, what was at the top stays about there.
  useLayoutEffect(() => {
    const scale = zoom / zoomed.current
    zoomed.current = zoom
    const scroller = scrollerOf(root.current)
    if (!scroller || scale === 1) return
    const { top, below } = seen.current
    const now = placeTop(scroller, root.current)
    scroller.scrollTop =
      now !== null && below !== null && below >= 0 && below < scroller.clientHeight
        ? now - below
        : top * scale
  }, [root, zoom])

  useEffect(() => {
    const scroller = scrollerOf(root.current)
    if (!scroller) return
    const note = (): void => {
      const top = placeTop(scroller, root.current)
      seen.current = { top: scroller.scrollTop, below: top === null ? null : top - scroller.scrollTop }
    }
    note()
    scroller.addEventListener('scroll', note)
    // Another width wraps the text anew.
    let width = scroller.clientWidth
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => {
            if (scroller.clientWidth === width) return
            width = scroller.clientWidth
            const top = placeTop(scroller, root.current)
            const { below } = seen.current
            if (top !== null && below !== null && below >= 0 && below < scroller.clientHeight) {
              scroller.scrollTop = top - below
            }
          })
    observer?.observe(scroller)
    return () => {
      observer?.disconnect()
      scroller.removeEventListener('scroll', note)
    }
  }, [root, at, len])
}
