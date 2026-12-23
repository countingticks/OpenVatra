/** The first thing in view from `top` on: what a reader looks at. */
function firstInView(content: Element, top: number): Element {
  for (const child of content.children) {
    const rect = child.getBoundingClientRect()
    if (rect.height > 0 && rect.bottom > top) return rect.top >= top ? child : firstInView(child, top)
  }
  return content
}

/**
 * Makes a change that can give the content of `scroller` other heights, with what is at the top of its view still there
 * afterwards. The browser does that too (scroll anchoring), but not around the side panel's slide, where the content also
 * gets a transform.
 */
export function keepingPlace<T>(scroller: HTMLElement | null, change: () => T): T {
  if (!scroller) return change()
  const first = firstInView(scroller, scroller.getBoundingClientRect().top)
  const before = first.getBoundingClientRect().top
  const result = change()
  const moved = first.getBoundingClientRect().top - before
  if (moved !== 0) scroller.scrollTop += moved
  return result
}
