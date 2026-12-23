import { useMemo, useRef, type ReactNode } from 'react'
import { plainAbove } from '@app/ui/highlightCode'
import { drawsMarks, Markdown } from '@app/ui/Markdown'
import { TextView } from './TextView'
import { stretchOf, usePlaceInView, type FileViewProps } from './usePlaceInView'

/** No address is allowed, so every link and image of the file is plain text (decision 178). */
const noLinks: readonly string[] = []

function Mark({ children }: { children: ReactNode }): React.JSX.Element {
  return <mark className="bg-linked text-inherit">{children}</mark>
}

function Formatted({ text, place, asked, zoom }: FileViewProps): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const passage = stretchOf(text, place)
  usePlaceInView(root, place, asked, zoom)
  return (
    <div ref={root} className="mx-auto max-w-[720px] p-1.5 text-sm leading-[1.6]">
      <Markdown
        text={text}
        links={noLinks}
        marks={passage ? [passage] : undefined}
        Mark={Mark}
        marksEverywhere
        blocks
      />
    </div>
  )
}

/**
 * A Markdown file, formatted, with the passage in grey. A place that is only in a code block is shown in the plain text,
 * and so is a long file.
 */
export function MarkdownView(props: FileViewProps): React.JSX.Element {
  const { text, place } = props
  const formatted = useMemo(() => {
    if (text.length > plainAbove) return false
    const passage = stretchOf(text, place)
    try {
      const marked = drawsMarks(text, passage ? [passage] : [])
      return place === null || marked
    } catch (error) {
      // Nested too deep for the parser. The panel has no error boundary, so this would take the whole window down.
      console.error('Could not format a Markdown file', error)
      return false
    }
  }, [text, place])
  return formatted ? <Formatted {...props} /> : <TextView {...props} />
}
