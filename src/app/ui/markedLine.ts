/**
 * Where the line of the character before `at` is in the window, read from the layer of a `MarkedField`: a textarea
 * can't tell where its caret is. Null without a layer, or when there is nothing to read.
 */
export function markedLine(field: HTMLTextAreaElement, at: number): { top: number; bottom: number } | null {
  const layer = field.previousElementSibling
  if (!layer || at < 1) return null
  const texts = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  let from = 0
  for (let node = texts.nextNode() as Text | null; node; node = texts.nextNode() as Text | null) {
    if (at <= from + node.length) {
      const range = document.createRange()
      range.setStart(node, at - from - 1)
      range.setEnd(node, at - from)
      const { top, bottom, height } = range.getBoundingClientRect()
      return height === 0 ? null : { top, bottom }
    }
    from += node.length
  }
  return null
}
