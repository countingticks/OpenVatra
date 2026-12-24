import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@app/lib/utils'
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
  scrolls,
  sliding
}: {
  tab: PanelTab
  name: string
  /** Undefined while it loads; null when it can't be loaded. */
  text: string | undefined | null
  /** By tab id. */
  scrolls: React.RefObject<Map<number, KeptScroll>>
  /** The panel is on its way in or out. */
  sliding: boolean
}): React.JSX.Element {
  const { id, asked } = tab
  const View = views[fileKind(name)]
  // A text that comes while the panel slides waits for its end: drawing it would hold up the slide.
  const [came, setCame] = useState<'before' | 'during' | null>(typeof text === 'string' ? 'before' : null)
  if (came === null && typeof text === 'string') setCame(sliding ? 'during' : 'before')
  const [drawn, setDrawn] = useState(came === 'before')
  if (!drawn && came !== null && !(came === 'during' && sliding)) setDrawn(true)
  const ready = typeof text === 'string' && drawn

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

  if (text === null)
    return <p className="p-4.5 text-destructive select-text">Couldn&apos;t load this file.</p>
  if (text === undefined || !drawn) return <p className="p-4.5 text-muted-foreground">Loading…</p>
  const place = tab.steps[tab.step]?.place ?? null
  return (
    // The space around the file is here, not on what scrolls: a header or line numbers that stay would stop short of it.
    <div
      ref={root}
      style={{ zoom: tab.zoom }}
      className={cn('group/file p-3', came === 'during' && 'animate-[fresh-in_200ms_var(--panel-ease)]')}
    >
      <View name={name} text={text} place={place} asked={asked} zoom={tab.zoom} />
    </div>
  )
}
