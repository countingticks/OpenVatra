import { useCallback, useEffect, useRef, useState } from 'react'
import { rowsThatFit } from './listPages'

export interface ListPages {
  /** On the list; its top and the dialog's bottom give the room. */
  listRef: React.RefCallback<HTMLElement>
  perPage: number
  /** From 0. */
  page: number
  /** The index of the page's first row: page × perPage. */
  first: number
  turn: (page: number) => void
}

/** Rows a page holds before the list has been measured, or where nothing has a height (jsdom). */
const startingRows = 10
/** Left free under the list. */
const bottomGap = 14

/** The top of an element in layout pixels, summed along its offset parents: unaffected by scale and scrolling. */
function layoutTop(element: HTMLElement): number {
  let top = 0
  for (let node: HTMLElement | null = element; node; node = node.offsetParent as HTMLElement | null) {
    top += node.offsetTop
  }
  return top
}

/**
 * How many rows of a list fit between its top and the bottom of the scroller that holds it, and the page shown. It
 * remembers the first row of the page last turned to, so after a resize the page still holds that row.
 */
export function useListPages(list: { total: number; rowHeight: number; more?: boolean }): ListPages {
  const { total, rowHeight, more = false } = list
  const [room, setRoom] = useState<number | null>(null)
  const [anchor, setAnchor] = useState(0)
  const stop = useRef<(() => void) | null>(null)

  const listRef = useCallback((element: HTMLElement | null): void => {
    stop.current?.()
    stop.current = null
    const scroller = element?.closest<HTMLElement>('[data-scroller]')
    if (!element || !scroller) return
    const measure = (): void => {
      if (scroller.clientHeight <= 0) return setRoom(null)
      setRoom(scroller.clientHeight - (layoutTop(element) - layoutTop(scroller)) - bottomGap)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    stop.current = () => observer.disconnect()
  }, [])
  useEffect(() => () => stop.current?.(), [])

  const perPage = room === null ? startingRows : rowsThatFit(room, rowHeight, total, more)
  const last = Math.max(0, Math.ceil(total / perPage) - 1)
  const page = Math.min(Math.floor(anchor / perPage), last)
  return {
    listRef,
    perPage,
    page,
    first: page * perPage,
    turn: (next) => setAnchor(next * perPage)
  }
}
