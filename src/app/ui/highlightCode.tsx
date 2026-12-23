import type { ReactNode } from 'react'
import rehypeHighlight from 'rehype-highlight'

/**
 * A file longer than this, in characters, is shown plain: code without colours, Markdown unformatted. Reading it for
 * either would hold up the window.
 */
export const plainAbove = 200_000

/** The little of hast the highlighter writes. */
interface Node {
  type: string
  value?: string
  properties?: { className?: unknown }
  children?: Node[]
}

interface Stretch {
  from: number
  to: number
}

const highlight = rehypeHighlight()

/** The text as the highlighter's spans and texts, or as one text without colours. */
function coloured(text: string, language: string | null): Node[] {
  const plain: Node = { type: 'text', value: text }
  if (language === null || text.length > plainAbove) return [plain]
  const code = {
    type: 'element',
    tagName: 'code',
    properties: { className: [`language-${language}`] },
    children: [plain]
  }
  const tree = {
    type: 'root',
    children: [{ type: 'element', tagName: 'pre', properties: {}, children: [code] }]
  }
  // It only reports a language it doesn't know, which then stays without colours.
  const file = { message: () => undefined }
  highlight(tree as Parameters<typeof highlight>[0], file as unknown as Parameters<typeof highlight>[1])
  return code.children
}

/** A text with the marked part of it in a `<mark>`; `at` is its place in the whole text. */
function cut(value: string, at: number, mark: Stretch | null): ReactNode {
  const from = Math.max(0, (mark?.from ?? 0) - at)
  const to = Math.min(value.length, (mark?.to ?? 0) - at)
  if (from >= to) return value
  return (
    <>
      {value.slice(0, from)}
      <mark className="bg-linked text-inherit">{value.slice(from, to)}</mark>
      {value.slice(to)}
    </>
  )
}

/** The text as coloured spans, with `mark` around the stretch from–to. */
export function highlightCode(text: string, language: string | null, mark: Stretch | null): ReactNode {
  let at = 0
  const draw = (node: Node, key: number): ReactNode => {
    if (node.value !== undefined) {
      const start = at
      at += node.value.length
      return <span key={key}>{cut(node.value, start, mark)}</span>
    }
    const { className } = node.properties ?? {}
    return (
      <span key={key} className={Array.isArray(className) ? className.join(' ') : undefined}>
        {node.children?.map(draw)}
      </span>
    )
  }
  return coloured(text, language).map(draw)
}
