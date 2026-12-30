/** What the reader had at the top: the very end, or an element and how much of its height was above the view. */
type Spot = 'end' | { element: Element; above: number }

/** How long the scrolling must rest before its place is noted: reading the page at every step would slow it down. */
const restMs = 100
/** How far below the view's top an element is looked for, and in which steps: a gap between two holds only their box. */
const lookDown = 60
const lookStep = 6
/** A turn above that was skipped takes its new height only when it is drawn, a frame or two after the zoom. */
const framesAfter = 3

function spotOf(scroller: HTMLElement): Spot | null {
  const { scrollTop, scrollHeight, clientHeight } = scroller
  if (scrollTop <= 0) return null
  if (scrollHeight - scrollTop - clientHeight <= 1) return 'end'
  const view = scroller.getBoundingClientRect()
  let spot: Spot | null = null
  let smallest = Infinity
  for (let down = 1; down <= lookDown; down += lookStep) {
    // Under what may lie over it, such as a dialog.
    const element = document
      .elementsFromPoint(view.left + view.width / 2, view.top + down)
      .find((hit) => hit !== scroller && scroller.contains(hit))
    if (!element) continue
    const { top, height } = element.getBoundingClientRect()
    if (height === 0 || height >= smallest) continue
    smallest = height
    spot = { element, above: (view.top - top) / height }
  }
  return spot
}

/**
 * Keeps what is read in `scroller` in its place when the app is zoomed and its text wraps anew. The browser does that
 * for another width, but not for a zoom. Gives the function that ends it.
 */
export function keepPlaceOnZoom(scroller: HTMLElement): () => void {
  let density = window.devicePixelRatio
  let spot: Spot | null = null
  /** Where it was put after a zoom. The spot stays until the reader scrolls, so zooming back leads back. */
  let put: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame = 0

  function noteSoon(): void {
    clearTimeout(timer)
    timer = setTimeout(() => (spot = spotOf(scroller)), restMs)
  }

  function onScroll(): void {
    if (put !== null && Math.abs(scroller.scrollTop - put) <= 1) return
    put = null
    spot = null
    noteSoon()
  }

  // Comes before the scroll event of the same frame, and so before the zoom could be taken for the reader's scrolling.
  function onResize(): void {
    if (window.devicePixelRatio === density) return
    density = window.devicePixelRatio
    cancelAnimationFrame(frame)
    putBack(framesAfter)
  }

  function putBack(framesLeft: number): void {
    if (spot === 'end') scroller.scrollTop = scroller.scrollHeight
    else if (spot?.element.isConnected) {
      const { top, height } = spot.element.getBoundingClientRect()
      scroller.scrollTop += top + spot.above * height - scroller.getBoundingClientRect().top
    } else return
    put = scroller.scrollTop
    if (framesLeft > 0) frame = requestAnimationFrame(() => putBack(framesLeft - 1))
  }

  // An answer that is done is drawn anew: the element that was noted is gone then.
  const redrawn = new MutationObserver(() => {
    if (spot === null || spot === 'end' || spot.element.isConnected) return
    spot = null
    noteSoon()
  })
  redrawn.observe(scroller, { childList: true, subtree: true })

  noteSoon()
  scroller.addEventListener('scroll', onScroll)
  window.addEventListener('resize', onResize)
  return () => {
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    redrawn.disconnect()
    scroller.removeEventListener('scroll', onScroll)
    window.removeEventListener('resize', onResize)
  }
}
