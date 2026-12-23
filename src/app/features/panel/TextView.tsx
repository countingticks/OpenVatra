import { useRef } from 'react'
import { stretchOf, usePlaceInView, type FileViewProps } from './usePlaceInView'

/** A file's text as it is, with the passage in grey. */
export function TextView({ text, place, asked, zoom }: FileViewProps): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const passage = stretchOf(text, place)
  usePlaceInView(root, place, asked, zoom)

  return (
    <div ref={root} className="p-1.5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap select-text">
      {passage ? (
        <>
          {text.slice(0, passage.from)}
          <mark className="bg-linked text-inherit">{text.slice(passage.from, passage.to)}</mark>
          {text.slice(passage.to)}
        </>
      ) : (
        text
      )}
    </div>
  )
}
