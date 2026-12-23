import { useEffect, useLayoutEffect, useRef } from 'react'
import type { PanelPlace } from './panelSlice'

interface TextViewProps {
  text: string
  /** The passage to mark and scroll to. */
  place: PanelPlace | null
  /** Changes each time the place is asked for: it scrolls there again. */
  asked: number
}

/** The tab's content, which this scrolls in. Its `relative` makes offsetTop count from its top. */
const scrollerOf = (element: Element | null): HTMLElement | null =>
  element?.closest<HTMLElement>('[role="tabpanel"]') ?? null

/** A file's text as it is, with the passage in grey. */
export function TextView({ text, place, asked }: TextViewProps): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const passage = useRef<HTMLElement>(null)
  const from = place?.at ?? 0
  const to = from + (place?.len ?? 0)
  const marked = from >= 0 && from < to && to <= text.length

  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current)
    if (!scroller) return
    // Set, not animated: the reader asked for this place.
    scroller.scrollTop = passage.current ? passage.current.offsetTop - scroller.clientHeight / 3 : 0
  }, [asked, marked, from])

  // Another width wraps the text anew: a passage that was in view stays where it was.
  useEffect(() => {
    const scroller = scrollerOf(root.current)
    if (!scroller || !marked || typeof ResizeObserver === 'undefined') return
    let width = scroller.clientWidth
    let below = 0
    const note = (): void => {
      below = (passage.current?.offsetTop ?? 0) - scroller.scrollTop
    }
    note()
    const observer = new ResizeObserver(() => {
      if (scroller.clientWidth === width) return
      width = scroller.clientWidth
      if (passage.current && below >= 0 && below < scroller.clientHeight) {
        scroller.scrollTop = passage.current.offsetTop - below
      }
    })
    observer.observe(scroller)
    scroller.addEventListener('scroll', note)
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', note)
    }
  }, [marked, from])

  return (
    <div ref={root} className="p-1.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap select-text">
      {marked ? (
        <>
          {text.slice(0, from)}
          <mark ref={passage} className="bg-linked text-inherit">
            {text.slice(from, to)}
          </mark>
          {text.slice(to)}
        </>
      ) : (
        text
      )}
    </div>
  )
}
