// Where a PDF's pages stand in the side panel, and which of them are drawn. Pure; px.

/** The space around the pages. */
export const pagePad = 12
export const pageGap = 10
/** A page's width at 100% zoom, where the panel has the room. */
export const pageMax = 820
/** The pixels of one canvas. */
export const canvasMax = 16_000_000
/** A canvas with a longer side isn't drawn by the browser, however few pixels it has. */
const canvasSideMax = 32_767
export const drawTimeout = 20_000
/** A file can claim any number of pages, and each one shown has an element. */
export const pagesMax = 10_000

export interface PagesLayout {
  width: number
  tops: number[]
  heights: number[]
}

/** The pages under each other, `ratio` being a page's height by its width. */
export function layOut(count: number, width: number, ratio: (page: number) => number): PagesLayout {
  const tops: number[] = []
  const heights: number[] = []
  let top = pagePad
  for (let page = 0; page < count; page++) {
    const height = Math.max(1, Math.round(width * ratio(page)))
    tops.push(top)
    heights.push(height)
    top += height + pageGap
  }
  return { width, tops, heights }
}

/** The pages (from 0) that lie less than `reach` outside of what is seen; the nearest one if there is none. */
export function pagesNear(
  tops: readonly number[],
  heights: readonly number[],
  at: number,
  seen: number,
  reach: number
): [first: number, last: number] {
  const end = tops.length - 1
  let first = 0
  while (first < end && tops[first] + heights[first] <= at - reach) first++
  let last = first
  while (last < end && tops[last + 1] < at + seen + reach) last++
  return [first, last]
}

/** Canvas pixels per px: the device's ratio, less when that is over what a canvas may have. */
export function canvasScale(width: number, height: number, ratio: number): number {
  return Math.min(ratio, Math.sqrt(canvasMax / (width * height)), canvasSideMax / Math.max(width, height))
}

/** A place on a page that keeps its height in the view while the pages change their sizes. */
export interface PageSpot {
  page: number
  /** How far down the page, as a part of its height; below 0 in the space above it. */
  into: number
  /** How far below the view's top. */
  line: number
}

/** What is a third down the view, or nearer to its top close to the start of the file, which so stays in view. */
export function spotAt({ tops, heights }: PagesLayout, scrollTop: number, seen: number): PageSpot {
  const line = Math.min(scrollTop, seen / 3)
  const [page] = pagesNear(tops, heights, scrollTop + line, 0, 0)
  return { page, into: (scrollTop + line - tops[page]) / heights[page], line }
}

/** The scroll position that shows the spot where it was. */
export function scrollTo({ tops, heights }: PagesLayout, { page, into, line }: PageSpot): number {
  // The start of the file, with the space above it.
  if (line === 0) return 0
  const at = Math.min(page, tops.length - 1)
  return tops[at] + into * heights[at] - line
}
