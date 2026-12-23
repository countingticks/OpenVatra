import { useMemo, useRef } from 'react'
import { highlightCode } from '@app/ui/highlightCode'
import { codeLanguage } from './fileKind'
import { stretchOf, usePlaceInView, type FileViewProps } from './usePlaceInView'

/** 1 to the number of lines, one below the other; the empty line after a last line end has none. */
function lineNumbers(text: string): string {
  let count = text.endsWith('\n') ? 0 : 1
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) count++
  return Array.from({ length: count }, (_, line) => line + 1).join('\n')
}

/** A file of code, in colours and with line numbers, with the passage in grey. */
export function CodeView({
  name,
  text,
  place,
  asked,
  zoom
}: FileViewProps & { name: string }): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  usePlaceInView(root, place, asked, zoom)
  const numbers = useMemo(() => lineNumbers(text), [text])
  const code = useMemo(
    () => highlightCode(text, codeLanguage(name), stretchOf(text, place)),
    [text, name, place]
  )

  return (
    <div ref={root} className="flex w-max min-w-full font-mono text-[12.5px] leading-[1.6] whitespace-pre">
      {/* It reaches over the space around the file, or code scrolled sideways would show left of it. */}
      <div
        aria-hidden
        className="sticky left-0 z-[1] -ml-3 shrink-0 bg-background pr-3.5 pl-4 text-right text-muted-foreground/60 select-none"
      >
        {numbers}
      </div>
      <pre className="font-[inherit] select-text">
        <code className="font-[inherit]">{code}</code>
      </pre>
    </div>
  )
}
