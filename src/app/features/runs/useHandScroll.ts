import { useEffect, useLayoutEffect, useRef } from 'react'

/**
 * Calls `onScroll` when the user scrolls the chat; not when typing or the chat itself moves it. A `scroll` event says
 * nothing about its cause, so what is remembered is whether the last thing done by hand was a scrolling gesture.
 */
export function useHandScroll({
  scroller,
  field,
  text,
  active,
  onScroll
}: {
  scroller?: React.RefObject<HTMLElement | null>
  field: React.RefObject<HTMLElement | null>
  /** The field's text: a change means the last thing done by hand was typing. */
  text: string
  /** Listens only while true. */
  active: boolean
  onScroll(): void
}): void {
  const byHand = useRef(false)
  const call = useRef(onScroll)
  useLayoutEffect(() => {
    call.current = onScroll
  })
  useLayoutEffect(() => {
    byHand.current = false
  }, [text])

  useEffect(() => {
    const el = scroller?.current
    // The scrollbar is drawn beside the scroller, not in it.
    const area = el?.parentElement
    const input = field.current
    if (!active || !el || !area || !input) return
    byHand.current = false
    const mark = (): void => {
      byHand.current = true
    }
    const press = (event: PointerEvent): void => {
      // The middle button is Windows' autoscroll; a press outside the scroller is one on its scrollbar.
      if (event.button === 1 || !el.contains(event.target as Node)) mark()
    }
    // Page Up and Down scroll the chat from a field that doesn't scroll, and leave the caret where it is.
    const key = (event: KeyboardEvent): void => {
      if (event.key === 'PageUp' || event.key === 'PageDown') mark()
    }
    const scrolled = (): void => {
      if (byHand.current) call.current()
    }
    const listening = new AbortController()
    const options = { capture: true, passive: true, signal: listening.signal }
    area.addEventListener('wheel', mark, options)
    area.addEventListener('touchmove', mark, options)
    area.addEventListener('pointerdown', press, options)
    input.addEventListener('keydown', key, options)
    el.addEventListener('scroll', scrolled, options)
    return () => listening.abort()
  }, [scroller, field, active])
}
