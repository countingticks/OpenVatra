/** The element a marked stretch becomes; Markdown's components render it. */
export const markTag = 'text-mark'

/** A stretch of the text given to Markdown, in UTF-16 units. */
export interface TextMark {
  from: number
  to: number
}

/** What a piece carries for its component. */
export interface MarkPiece {
  /** The mark's place in the list. */
  index: number
  /** The mark's first piece. */
  first: boolean
  /** The mark's last piece. */
  last: boolean
}

/** The little of hast this plugin touches. */
interface Node {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
  data?: object
  position?: { start: { offset?: number }; end: { offset?: number } }
}

interface MarkOptions {
  /** In order, without overlaps, in the text as it was parsed (after normalizeMath). */
  marks: readonly TextMark[]
  /** The text as it was parsed. */
  source: string
  /** Headings and tables are entered like paragraphs. */
  everywhere?: boolean
}

/** A child, or a part of a text node, with the marks its two ends lie in. */
interface Item {
  node: Node
  /** `none` outside every mark; undefined for what has no place in the source (a formula, the end of a line). */
  start?: number
  end?: number
  /** A block: a piece never goes around it, and what stands beside it has no text on that side. */
  block?: boolean
  /** Not to be wrapped whole: pieces go inside it. */
  enter?: boolean
}

/** Nothing inside this is marked. */
const plain = 'pre'
/** Pieces go inside these only with `everywhere`. */
const special = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td'])
/** Pieces go inside these. */
const blocks = new Set(['p', 'ul', 'ol', 'li', 'blockquote', 'section', 'div', 'hr'])

const none = -1

const entityRe = /^&(?:#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{0,31});/i
const punctuationRe = /[!-/:-@[-`{-~]/

/**
 * Where each character of a text node is in the source, or null when the two can't be matched. They differ at
 * escapes, entities, and the white space and quote signs around a line break. `verbatim`: code, which has neither
 * escapes nor entities.
 */
function placesOf(
  value: string,
  source: string,
  from: number,
  to: number,
  verbatim: boolean
): number[] | null {
  const places: number[] = []
  let at = from
  if (verbatim) while (at < to && source[at] === '`') at++
  while (places.length < value.length) {
    if (at >= to) return null
    const wanted = value[places.length]
    const found = source[at]
    if (!verbatim && found === '\\' && source[at + 1] === wanted && punctuationRe.test(wanted)) {
      places.push(at)
      at += 2
      continue
    }
    const entity = !verbatim && found === '&' ? entityRe.exec(source.slice(at, at + 40))?.[0] : undefined
    // One that names no character stays as written; `&amp;` is the only one whose character starts another.
    if (entity !== undefined && (entity === '&amp;' || !value.startsWith(entity, places.length))) {
      const decoded = String.fromCodePoint(value.codePointAt(places.length) ?? 0)
      for (let i = 0; i < decoded.length; i++) places.push(at)
      at += entity.length
      continue
    }
    // Code shows its line ends as spaces.
    if (found === wanted || (verbatim && found === '\n' && wanted === ' ')) {
      places.push(at)
      at++
      if (found === '\n') while (at < to && ' \t>'.includes(source[at])) at++
    } else if (found === ' ' || found === '\t' || found === '\r') {
      at++
    } else return null
  }
  return places
}

function hasClass(node: Node, matches: (name: string) => boolean): boolean {
  const classes = node.properties?.className
  return Array.isArray(classes) && classes.some((name) => matches(String(name)))
}

/** Whether a reader sees anything of it; white space alone gets no piece. */
function isSeen(node: Node): boolean {
  if (node.value !== undefined) return node.value.trim() !== ''
  return node.tagName === 'img' || (node.children?.some(isSeen) ?? false)
}

/** The mark on one side of the item at `index`: undefined when there is no text there. */
function markBeside(items: readonly Item[], index: number, step: 1 | -1): number | undefined {
  for (let i = index + step; i >= 0 && i < items.length; i += step) {
    if (items[i].block) return undefined
    if (items[i].start !== undefined) return step === 1 ? items[i].start : items[i].end
  }
  return undefined
}

/** The mark an item is wholly inside of, or `none`. */
function markOf(items: readonly Item[], index: number): number {
  const { start, end, block, enter } = items[index]
  if (block || enter) return none
  if (start !== undefined) return start === end ? start : none
  const before = markBeside(items, index, -1)
  const after = markBeside(items, index, 1)
  if (before === undefined || after === undefined) return before ?? after ?? none
  return before === after ? before : none
}

/** Wraps the marked stretches. Goes last, so formulas and highlighted code are there to be left alone. */
export function rehypeMarks({ marks, source, everywhere = false }: MarkOptions): (tree: Node) => void {
  const markAt = (offset: number): number =>
    marks.findIndex((mark) => mark.from <= offset && offset < mark.to)

  /** A text node, cut where a mark starts or ends. */
  const cut = (node: Node, value: string, from: number, to: number, verbatim: boolean): Item[] => {
    if (!marks.some((mark) => mark.from < to && mark.to > from)) return [{ node, start: none, end: none }]
    const places = placesOf(value, source, from, to, verbatim)
    if (places === null) {
      const middle = markAt(Math.floor((from + to) / 2))
      return [{ node, start: middle, end: middle }]
    }
    const items: Item[] = []
    let start = 0
    for (let i = 1; i <= value.length; i++) {
      const mark = markAt(places[start])
      if (i < value.length && markAt(places[i]) === mark) continue
      items.push({ node: { type: node.type, value: value.slice(start, i) }, start: mark, end: mark })
      start = i
    }
    return items.length === 1 ? [{ ...items[0], node }] : items
  }

  const itemsOf = (node: Node, inCode: boolean): Item[] => {
    const from = node.position?.start.offset
    const to = node.position?.end.offset
    const place = from === undefined || to === undefined ? null : { from, to }
    if (node.value !== undefined) {
      return place === null || node.value === ''
        ? [{ node }]
        : cut(node, node.value, place.from, place.to, inCode || node.type !== 'text')
    }
    const tag = node.tagName ?? ''
    if (
      tag === plain ||
      (special.has(tag) && !everywhere) ||
      hasClass(node, (name) => name === 'katex-display')
    ) {
      return [{ node, block: true }]
    }
    // Before its position is read: KaTeX may give its nodes positions of their own, in the formula's HTML.
    if (hasClass(node, (name) => name.startsWith('katex'))) return [{ node }]
    if (blocks.has(tag) || special.has(tag)) return [{ node, block: true, enter: true }]
    if (place === null) return [{ node, start: none, end: none }]
    // By its text, not its signs: a mark that starts at the first word of "**bold** text" holds all of the bold.
    const inside = (node.children ?? [])
      .flatMap((child) => itemsOf(child, tag === 'code'))
      .filter((item) => isSeen(item.node))
    const start = inside[0]?.start ?? markAt(place.from)
    const end = inside.at(-1)?.end ?? markAt(place.to - 1)
    return [{ node, start, end, enter: start === none || start !== end }]
  }

  return (tree) => {
    /** Each mark's latest piece. */
    const latest = new Map<number, MarkPiece>()

    /** Neighbours inside one mark, as one piece; a line's end at its edges stays outside. */
    const piece = (run: readonly Item[], index: number): Node[] => {
      const placed = (item: Item): boolean => item.start !== undefined || isSeen(item.node)
      const from = run.findIndex(placed)
      const to = run.findLastIndex(placed) + 1
      const nodes = run.map((item) => item.node)
      const children = nodes.slice(Math.max(0, from), to)
      if (!children.some(isSeen)) return nodes
      const before = latest.get(index)
      if (before) before.last = false
      const data: MarkPiece = { index, first: before === undefined, last: true }
      latest.set(index, data)
      return [
        ...nodes.slice(0, from),
        { type: 'element', tagName: markTag, properties: {}, children, data },
        ...nodes.slice(to)
      ]
    }

    // In reading order, so the first piece made for a mark is the first one read.
    const visit = (parent: Node): void => {
      if (!parent.children) return
      const items = parent.children.flatMap((child) => itemsOf(child, parent.tagName === 'code'))
      const children: Node[] = []
      for (let i = 0; i < items.length;) {
        const mark = markOf(items, i)
        if (mark === none) {
          if (items[i].enter) visit(items[i].node)
          children.push(items[i].node)
          i++
          continue
        }
        let end = i + 1
        while (end < items.length && markOf(items, end) === mark) end++
        children.push(...piece(items.slice(i, end), mark))
        i = end
      }
      parent.children = children
    }

    visit(tree)
  }
}
