import { useMemo, useRef } from 'react'
import { blockClass, blockGroups, marked, textBlocks } from '@app/ui/textBlocks'
import { stretchOf, usePlaceInView, type FileViewProps } from './usePlaceInView'

/** A file's text as it is, with the passage in grey. */
export function TextView({ text, place, asked, zoom }: FileViewProps): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  usePlaceInView(root, place, asked, zoom)
  const blocks = useMemo(() => {
    const passage = stretchOf(text, place)
    const drawn = textBlocks(text).map(({ from, to }) => (
      <div key={from} className={blockClass}>
        {marked(text.slice(from, to), from, passage)}
      </div>
    ))
    return blockGroups(drawn, 'div')
  }, [text, place])

  return (
    <div ref={root} className="p-1.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap select-text">
      {blocks}
    </div>
  )
}
