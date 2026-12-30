import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { flushSync } from 'react-dom'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { KeptScroll } from './FileView'
import {
  layOut,
  pageMax,
  pagePad,
  pagesMax,
  pagesNear,
  scrollTo,
  spotAt,
  type PagesLayout,
  type PageSpot
} from './pdfLayout'
import type { PanelPlace } from './panelSlice'
import { PdfPage, type PageJob } from './PdfPage'
import { pagePassages, type PagePassage } from './pdfPassage'
import { scrollerOf } from './usePlaceInView'

/** After the last change of the zoom, the width or the screen's pixels. */
const redrawDelay = 150

/** The first and the last page (from 0) of a stretch. */
type Pages = [first: number, last: number]
interface Ranges {
  visible: Pages
  /** Drawn: within one height of the view. */
  near: Pages
  /** Keeps what was drawn: within two. */
  kept: Pages
}
type DoneJob = PageJob & { ok: boolean }

/** A zoom of the app, or a move to another screen, changes the pixels for each px; every such change resizes. */
function watchResize(changed: () => void): () => void {
  window.addEventListener('resize', changed)
  return () => window.removeEventListener('resize', changed)
}

const within = ([first, last]: Pages, page: number): boolean => first <= page && page <= last
const samePages = (a: Pages, b: Pages): boolean => a[0] === b[0] && a[1] === b[1]
const sameRanges = (a: Ranges, b: Ranges): boolean =>
  samePages(a.visible, b.visible) && samePages(a.near, b.near) && samePages(a.kept, b.kept)

function firstOf([first, last]: Pages, wanted: (page: number) => boolean): number | null {
  for (let page = first; page <= last; page++) if (wanted(page)) return page
  return null
}

/** The pages of a PDF under each other, drawn as they come near, one at a time. */
export function PdfPages({
  doc,
  ratio,
  paused,
  zoom,
  text,
  place,
  page: named,
  asked,
  tabId,
  scrolls
}: {
  doc: PDFDocumentProxy
  /** The first page's height by its width: it stands in for the pages that weren't read yet. */
  ratio: number
  /** Nothing is drawn: another document is about to come. */
  paused: boolean
  zoom: number
  /** The text the model read; undefined while it loads, null when there is none. */
  text: string | undefined | null
  /** The passage to go to, in that text. */
  place: PanelPlace | null
  /** The page (from 1) to open at when there is no passage to look for. */
  page?: number
  /** Changes each time the place is asked for. */
  asked: number
  tabId: number
  scrolls: React.RefObject<Map<number, KeptScroll>>
}): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const [ratios, setRatios] = useState<Partial<Record<number, number>>>({})
  const [ranges, setRanges] = useState<Ranges | null>(null)
  const [done, setDone] = useState<Partial<Record<number, DoneJob>>>({})
  const [turn, setTurn] = useState<number | null>(null)
  /** The size pages are drawn at; it follows the shown one. */
  const [drawAs, setDrawAs] = useState<{ width: number; zoom: number; density: number } | null>(null)
  /** Screen pixels for each px. */
  const density = useSyncExternalStore(watchResize, () => window.devicePixelRatio)
  /** Where a passage starts on its page, as a part of the height; null when the page hasn't got it. */
  const [found, setFound] = useState<{ passage: PagePassage; top: number | null } | null>(null)
  /** The part of the passage to go to: on the page that was named, or else its first. Undefined while the text loads. */
  const target = useMemo(() => {
    if (place === null || text === null) return null
    if (text === undefined) return undefined
    const parts = pagePassages(text, place)
    return parts.find(({ page }) => page === place.page) ?? parts[0] ?? null
  }, [text, place])

  const count = Math.min(doc.numPages, pagesMax)
  const width = Math.floor(Math.max(0, Math.min(pageMax, box.width - 2 * pagePad)) * zoom)
  const layout = useMemo(
    () => (width > 0 ? layOut(count, width, (page) => ratios[page] ?? ratio) : null),
    [count, width, ratios, ratio]
  )

  /** What the view shows, by the layout on screen. */
  const view = useRef<{
    layout: PagesLayout | null
    spot: PageSpot | null
    /** The last scroll position that was set or seen. */
    top: number
    asked: number
    /** It isn't at the passage that was asked for yet; a reader who scrolls ends that. */
    going: boolean
  }>({ layout: null, spot: null, top: 0, asked: 0, going: false })

  const look = useCallback((): void => {
    const scroller = scrollerOf(root.current)
    const shown = view.current.layout
    if (!scroller || !shown) return
    const { scrollTop, clientHeight } = scroller
    const reach = (heights: number): Pages =>
      pagesNear(shown.tops, shown.heights, scrollTop, clientHeight, heights * clientHeight)
    const next: Ranges = { visible: reach(0), near: reach(1), kept: reach(2) }
    setRanges((was) => (was && sameRanges(was, next) ? was : next))
    // What is no longer kept has to be drawn again. A page that failed doesn't try again just for that.
    setDone((was) => {
      const gone = Object.keys(was).filter((page) => was[+page]?.ok && !within(next.kept, +page))
      return gone.length === 0
        ? was
        : Object.fromEntries(Object.entries(was).filter(([page]) => !gone.includes(page)))
    })
  }, [])

  /** Scrolls there. Not animated: the reader asked for it, or shouldn't notice it. */
  const settle = useCallback(
    (top: number, spot?: PageSpot): void => {
      const scroller = scrollerOf(root.current)
      const now = view.current
      if (!scroller || !now.layout) return
      scroller.scrollTop = top
      now.top = scroller.scrollTop
      now.spot = spot ?? spotAt(now.layout, now.top, scroller.clientHeight)
      look()
    },
    [look]
  )

  const measure = useCallback((): void => {
    const scroller = scrollerOf(root.current)
    if (!scroller) return
    const { clientWidth, clientHeight } = scroller
    setBox((was) =>
      was.width === clientWidth && was.height === clientHeight
        ? was
        : { width: clientWidth, height: clientHeight }
    )
  }, [])

  useLayoutEffect(() => {
    measure()
    const scroller = scrollerOf(root.current)
    if (!scroller || typeof ResizeObserver === 'undefined') return
    // At once: the observer reports before the paint, and React would draw the pages' new size a frame later.
    const observer = new ResizeObserver(() => flushSync(measure))
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [measure])

  useEffect(() => {
    const scroller = scrollerOf(root.current)
    if (!scroller) return
    const onScroll = (): void => {
      const now = view.current
      if (!now.layout) return
      if (Math.abs(scroller.scrollTop - now.top) > 1) {
        now.top = scroller.scrollTop
        now.spot = spotAt(now.layout, now.top, scroller.clientHeight)
        now.going = false
      }
      look()
    }
    scroller.addEventListener('scroll', onScroll)
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [look])

  // Where the tab was left, for when it comes back.
  useLayoutEffect(() => {
    const now = view.current
    const kept = scrolls.current
    return () => {
      // One that was still on its way to the passage starts again.
      if (now.spot && !now.going) kept.set(tabId, { asked: now.asked, top: now.top, spot: now.spot })
    }
  }, [tabId, scrolls])

  // Another size of a page, the panel or the zoom: what was in view stays where it was.
  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current)
    const now = view.current
    if (!scroller || !layout || now.layout === layout) return
    const before = now.layout
    now.layout = layout
    const kept = scrolls.current.get(tabId)
    if (before === null && kept?.spot && kept.asked === asked) {
      now.asked = asked
      settle(scrollTo(layout, kept.spot), kept.spot)
    } else if (now.spot) settle(scrollTo(layout, now.spot), now.spot)
    if (before && before.width !== layout.width) {
      const middle = scroller.clientWidth / 2
      scroller.scrollLeft = ((scroller.scrollLeft + middle) * layout.width) / before.width - middle
    }
    // The pages may have brought a scroll bar.
    measure()
  }, [layout, tabId, asked, scrolls, settle, measure])

  const ready = layout !== null
  useLayoutEffect(() => {
    const now = view.current
    const scroller = scrollerOf(root.current)
    if (!ready || !now.layout || !scroller) return
    if (now.asked !== asked) {
      now.asked = asked
      now.going = true
      scroller.scrollLeft = 0
    }
    if (!now.going) return
    const top = target && now.layout.tops[target.page - 1]
    if (!target || typeof top !== 'number') {
      now.going = target === undefined
      // The page that was named, or the last one shown when there are fewer; else the start.
      const namedTop = target === null && named ? now.layout.tops[Math.min(named, count) - 1] : 0
      settle(namedTop)
    } else if (!found || found.passage !== target) {
      // The page first: where the passage is on it is known once it is drawn.
      settle(top)
    } else {
      now.going = false
      settle(
        found.top === null
          ? top
          : top + found.top * now.layout.heights[target.page - 1] - scroller.clientHeight / 3
      )
    }
  }, [ready, asked, target, named, count, found, settle])

  // Another height of the view shows other pages.
  useLayoutEffect(look, [look, box])

  useEffect(() => {
    if (width === 0 || (drawAs?.width === width && drawAs.zoom === zoom && drawAs.density === density)) return
    const timer = setTimeout(() => setDrawAs({ width, zoom, density }), drawAs === null ? 0 : redrawDelay)
    return () => clearTimeout(timer)
  }, [width, zoom, density, drawAs])

  const open = (page: number): boolean => {
    const last = done[page]
    if (last?.doc !== doc || page >= count) return page < count
    if (!last.ok) return last.zoom !== drawAs?.zoom
    return last.width !== drawAs?.width || last.density !== drawAs.density
  }
  let next: number | null = null
  if (ranges && drawAs && !paused) {
    // The one being drawn goes on while it is as wanted as any other.
    const goesOn = (pages: Pages): number | null =>
      turn !== null && within(pages, turn) && open(turn) ? turn : firstOf(pages, open)
    next = goesOn(ranges.visible) ?? goesOn(ranges.near)
  }
  if (next !== turn) setTurn(next)
  const job = useMemo(() => (drawAs ? { doc, ...drawAs } : null), [doc, drawAs])

  const onSize = useCallback(
    (page: number, read: number) => setRatios((was) => (was[page] === read ? was : { ...was, [page]: read })),
    []
  )
  const onEnd = useCallback(
    (page: number, ended: PageJob, ok: boolean) => setDone((was) => ({ ...was, [page]: { ...ended, ok } })),
    []
  )
  const onFound = useCallback((passage: PagePassage, top: number | null) => setFound({ passage, top }), [])

  return (
    // The browser's own scroll anchoring would move the view as well.
    <div
      ref={root}
      style={{ padding: pagePad }}
      className="flex w-max min-w-full flex-col items-center gap-2.5 [overflow-anchor:none]"
    >
      {layout?.heights.map((height, page) => {
        const label = `Page ${page + 1} of ${doc.numPages}`
        return ranges && within(ranges.kept, page) ? (
          <PdfPage
            key={page}
            index={page}
            label={label}
            width={width}
            height={height}
            job={page === next ? job : null}
            failed={done[page]?.ok === false}
            passage={target?.page === page + 1 ? target : null}
            onSize={onSize}
            onEnd={onEnd}
            onFound={onFound}
          />
        ) : (
          <div
            key={page}
            role="group"
            aria-label={label}
            style={{ width, height }}
            className="shrink-0 bg-white"
          />
        )
      })}
      {doc.numPages > count && (
        <p className="text-[13px] text-muted-foreground">
          Showing pages 1–{count.toLocaleString('en-US')} of {doc.numPages.toLocaleString('en-US')}.
        </p>
      )}
    </div>
  )
}
