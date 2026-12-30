import { isValidElement, type ReactNode } from 'react'
import ReactMarkdown, { type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { normalizeMath } from '@app/ui/normalizeMath'

// Module-level so the arrays aren't new objects on every streamed word.
// normalizeMath leaves only `$$…$$` as math, so remark-math's single-dollar form stays off (prices are text).
export const remarkPlugins: NonNullable<Options['remarkPlugins']> = [
  remarkGfm,
  [remarkMath, { singleDollarTextMath: false }]
]

/** The classes rehype-katex takes for a formula. */
const formula = /\b(language-math|math-inline|math-display)\b/

interface NodeProps {
  className?: string
  src?: string
  alt?: string
  children?: ReactNode
}

function shownText(node: ReactNode): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(shownText).join('')
  if (!isValidElement<NodeProps>(node)) return ''
  const { className, src, alt, children } = node.props
  if (formula.test(className ?? '')) return ''
  // As Markdown's own img does: a picture is never loaded, its name stands for it.
  if (node.type === 'img') return alt || src || ''
  return shownText(children)
}

// Find counts every answer again at each keystroke; parsing is the slow part.
const limit = 1000
const known = new Map<string, string>()

/** The text Markdown shows for `text`, without what the app adds and without formulas. */
export function markdownText(text: string): string {
  const hit = known.get(text)
  if (hit !== undefined) return hit
  let shown: string
  try {
    shown = shownText(ReactMarkdown({ children: normalizeMath(text), remarkPlugins }))
  } catch {
    // Nested too deep to parse.
    shown = text
  }
  if (known.size >= limit) known.clear()
  known.set(text, shown)
  return shown
}
