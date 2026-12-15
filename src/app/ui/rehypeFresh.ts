import type { FreshText } from './freshText'

/** The element a text node with fresh words becomes; Markdown's components render it. */
export const freshTag = 'fresh-text'

/** A stretch of a text node: plain, or the part of a fresh piece that lies in it. */
export type TextPart = string | { from: number; age: number; text: string }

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

interface FreshOptions {
  /** Offsets in the chunk as the model wrote it. */
  fresh: readonly FreshText[]
  /** The chunk as it was parsed, after normalizeMath. */
  source: string
  /** How many characters normalizeMath added before the fresh text. */
  added: number
  /** The chunk ends in a code fence that is still open. */
  openFence: boolean
}

/** Where `value` starts in the part of the source it was parsed from. */
function startOf(value: string, source: string, from: number, to: number): number {
  const raw = source.slice(from, to)
  // Later than `from` inside backticks, and in a fence, whose text gets a line end the source may not have.
  const found = raw.lastIndexOf(value.replace(/\n$/, ''))
  if (found >= 0) return from + found
  // An escape, an entity or a line's indent is in the source only. The fresh text is at the end, so count from there.
  return from + raw.trimEnd().length - value.trimEnd().length
}

/** Cuts a text that starts at `start` along the fresh pieces; null when none lies in it. */
function cut(value: string, start: number, fresh: readonly FreshText[]): TextPart[] | null {
  const parts: TextPart[] = []
  let done = 0
  for (const piece of fresh) {
    const from = Math.max(done, piece.from - start)
    const to = Math.min(value.length, piece.to - start)
    if (from >= to) continue
    if (from > done) parts.push(value.slice(done, from))
    parts.push({ from: piece.from, age: piece.age, text: value.slice(from, to) })
    done = to
  }
  if (done === 0) return null
  if (done < value.length) parts.push(value.slice(done))
  return parts
}

/** Marks the fresh words of a growing chunk. Goes last, so formulas and highlighted code are there to be left alone. */
export function rehypeFresh({ fresh, source, added, openFence }: FreshOptions): (tree: Node) => void {
  const sourceEnd = source.trimEnd().length

  /** `fence`: the open fence's place in the source, inside its `pre`. */
  const visit = (parent: Node, fence: { from: number; to: number } | null): void => {
    parent.children?.forEach((node, index) => {
      const from = node.position?.start.offset
      const to = node.position?.end.offset
      const place = from === undefined || to === undefined ? null : { from, to }
      if (node.type === 'text' && node.value !== undefined) {
        const at = place ?? fence
        if (at === null) return
        const parts = cut(node.value, startOf(node.value, source, at.from, at.to) - added, fresh)
        if (parts === null) return
        parent.children![index] = {
          type: 'element',
          tagName: freshTag,
          properties: {},
          children: [],
          data: { parts }
        }
        return
      }
      // KaTeX may give its nodes positions of their own, in the formula's HTML.
      const classes = node.properties?.className
      if (Array.isArray(classes) && classes.some((name) => String(name).startsWith('katex'))) return
      const opens = openFence && node.tagName === 'pre' && place !== null && place.to >= sourceEnd
      visit(node, opens ? place : fence)
    })
  }

  return (tree) => visit(tree, null)
}
