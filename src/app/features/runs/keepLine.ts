const hidden = 'data-no-pills'

/** The top of the character at `at`. */
function topOf(node: Text, at: number): number {
  const range = document.createRange()
  range.setStart(node, at)
  range.setEnd(node, at + 1)
  return range.getBoundingClientRect().top
}

/** The first character of `text`, in reading order, that starts at or below `top`. */
function firstFrom(text: HTMLElement, top: number): { node: Text; at: number } | null {
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    // A formula's characters don't stand in the order they are read.
    if (node.parentElement?.closest('.katex')) continue
    // White space may have no box, and so no place.
    const places = Array.from(node.data.matchAll(/\S/g), (match) => match.index)
    // Within a text node the tops only grow.
    let from = 0
    let to = places.length
    while (from < to) {
      const middle = (from + to) >> 1
      if (topOf(node, places[middle]) >= top) to = middle
      else from = middle + 1
    }
    if (from < places.length) return { node, at: places[from] }
  }
  return null
}

/**
 * Scrolls by as much as the pills just drawn in `text` moved the first line in view, before the browser paints.
 * `text`: the answer's root in LinkedText.
 */
export function keepLine(scroller: HTMLElement, text: HTMLElement): void {
  // Before anything of the layout is read: a turn just mounted is as high as its placeholder, and reading the layout
  // then cuts scrollTop to that height.
  const entry = text.closest<HTMLElement>('[data-entry]')
  entry?.style.setProperty('content-visibility', 'visible')
  try {
    const top = scroller.getBoundingClientRect().top
    const box = text.getBoundingClientRect()
    if (box.top >= top || box.bottom <= top) return
    text.setAttribute(hidden, '')
    const line = firstFrom(text, top)
    if (!line) return
    const before = topOf(line.node, line.at)
    text.removeAttribute(hidden)
    const moved = topOf(line.node, line.at) - before
    if (moved !== 0) scroller.scrollTop += moved
  } finally {
    text.removeAttribute(hidden)
    if (entry) {
      // It stays the placeholder's height until the turn was painted: before that the next read of the layout would
      // take the turn for 400px again, and cut scrollTop after all.
      entry.style.setProperty('contain-intrinsic-height', `auto ${entry.offsetHeight}px`)
      entry.style.removeProperty('content-visibility')
    }
  }
}
