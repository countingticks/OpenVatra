import { Fragment, type ReactNode } from 'react'
import rehypeHighlight from 'rehype-highlight'
import { blockClass, blockGroups, marked, textBlocks, type Stretch } from './textBlocks'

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

/** A piece of the text with the classes around it, outermost first. */
interface Piece extends Stretch {
  classes: string[]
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

function piecesOf(nodes: readonly Node[]): Piece[] {
  const pieces: Piece[] = []
  let at = 0
  const walk = (node: Node, classes: string[]): void => {
    if (node.value !== undefined) {
      pieces.push({ from: at, to: at + node.value.length, classes })
      at += node.value.length
      return
    }
    const { className } = node.properties ?? {}
    const own = Array.isArray(className) ? [...classes, className.join(' ')] : classes
    node.children?.forEach((child) => walk(child, own))
  }
  nodes.forEach((node) => walk(node, []))
  return pieces
}

/** The text as coloured spans in blocks of lines (textBlocks), with `mark` around the stretch from–to. */
export function highlightCode(text: string, language: string | null, mark: Stretch | null): ReactNode {
  const pieces = piecesOf(coloured(text, language))
  let next = 0
  const blocks = textBlocks(text).map((block) => {
    const drawn: ReactNode[] = []
    // A piece can go on in the next block: a long comment, or a text without colours.
    for (; next < pieces.length && pieces[next].from < block.to; next++) {
      const piece = pieces[next]
      const from = Math.max(piece.from, block.from)
      const to = Math.min(piece.to, block.to)
      const inner = marked(text.slice(from, to), from, mark)
      drawn.push(
        <Fragment key={from}>
          {piece.classes.reduceRight<ReactNode>(
            (inside, className) => (
              <span className={className}>{inside}</span>
            ),
            inner
          )}
        </Fragment>
      )
      if (piece.to > block.to) break
    }
    return (
      <span key={block.from} className={blockClass}>
        {drawn}
      </span>
    )
  })
  return blockGroups(blocks, 'span')
}
