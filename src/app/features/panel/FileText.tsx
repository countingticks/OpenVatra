import { useEffect, useLayoutEffect, useRef } from 'react'
import { keepPlaceOnZoom } from '@app/lib/keepPlaceOnZoom'
import { CodeView } from './CodeView'
import { fileKind, type FileKind } from './fileKind'
import type { KeptScroll } from './FileView'
import { MarkdownView } from './MarkdownView'
import { contentId } from './panelFocus'
import type { PanelTab } from './panelSlice'
import { TableView } from './TableView'
import { TextView } from './TextView'
import type { FileViewProps } from './usePlaceInView'

const views: Record<FileKind, React.ComponentType<FileViewProps & { name: string }>> = {
  pdf: TextView,
  markdown: MarkdownView,
  table: TableView,
  code: CodeView,
  text: TextView
}

/** A file's text, the way its kind is read. */
export function FileText({
  tab,
  name,
  text,
  scrolls
}: {
  tab: PanelTab
  name: string
  /** Undefined while it loads; null when it can't be loaded. */
  text: string | undefined | null
  /** By tab id. */
  scrolls: React.RefObject<Map<number, KeptScroll>>
}): React.JSX.Element {
  const { id, asked } = tab
  const View = views[fileKind(name)]
  const ready = typeof text === 'string'

  // After the view went to its place: a tab that comes back is where it was left, unless a place was asked for since.
  // A place among a PDF's pages says nothing about the text shown instead of them.
  useLayoutEffect(() => {
    const kept = scrolls.current.get(id)
    const content = document.getElementById(contentId)
    if (ready && content && kept?.asked === asked && !kept.spot) content.scrollTop = kept.top
  }, [ready, id, asked, scrolls])

  // Two frames on, every block of the text was drawn once; from then on those out of view are skipped (textBlocks).
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!ready) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => root.current?.setAttribute('data-drawn', ''))
    })
    return () => cancelAnimationFrame(frame)
  }, [ready])

  // Rows of code keep their place by themselves, wrapped text doesn't.
  useEffect(() => {
    const content = document.getElementById(contentId)
    return ready && content ? keepPlaceOnZoom(content) : undefined
  }, [ready])

  if (text === null)
    return <p className="p-4.5 text-destructive select-text">Couldn&apos;t load this file.</p>
  if (text === undefined) return <p className="p-4.5 text-muted-foreground">Loading…</p>
  const place = tab.steps[tab.step]?.place ?? null
  return (
    // The space around the file is here, not on what scrolls: a header or line numbers that stay would stop short of it.
    <div ref={root} style={{ zoom: tab.zoom }} className="group/file p-3">
      <View name={name} text={text} place={place} asked={asked} zoom={tab.zoom} />
    </div>
  )
}
