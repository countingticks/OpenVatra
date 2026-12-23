import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAttachmentTextQuery } from '@app/core/attachments'
import { cn } from '@app/lib/utils'
import { CodeView } from './CodeView'
import { fileKind, type FileKind } from './fileKind'
import { MarkdownView } from './MarkdownView'
import { contentId } from './panelFocus'
import type { PanelFile, PanelTab } from './panelSlice'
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

/** Where a tab was left, and what it had been asked for by then. */
export interface KeptScroll {
  asked: number
  top: number
}

/** An attached file, from the text the model read (decision 207). */
export const FileView = memo(function FileView({
  tab,
  file,
  scrolls,
  sliding
}: {
  tab: PanelTab
  file: PanelFile
  /** By tab id. */
  scrolls: React.RefObject<Map<number, KeptScroll>>
  /** The panel is on its way in or out. */
  sliding: boolean
}): React.JSX.Element {
  const { data: text, isError } = useAttachmentTextQuery({ id: file.id })
  const { id, asked } = tab
  const View = views[fileKind(file.name)]
  // A text that comes while the panel slides waits for its end: drawing it would hold up the slide.
  const [came, setCame] = useState<'before' | 'during' | null>(text === undefined ? null : 'before')
  if (came === null && text !== undefined) setCame(sliding ? 'during' : 'before')
  const [drawn, setDrawn] = useState(came === 'before')
  if (!drawn && came !== null && !(came === 'during' && sliding)) setDrawn(true)
  const ready = text !== undefined && drawn && !isError

  // After the view went to its place: a tab that comes back is where it was left, unless a place was asked for since.
  useLayoutEffect(() => {
    const kept = scrolls.current.get(id)
    const content = document.getElementById(contentId)
    if (ready && content && kept?.asked === asked) content.scrollTop = kept.top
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

  if (isError) return <p className="p-4.5 text-destructive select-text">Couldn&apos;t load this file.</p>
  if (text === undefined || !drawn) return <p className="p-4.5 text-muted-foreground">Loading…</p>
  const place = tab.steps[tab.step]?.place ?? null
  return (
    // The space around the file is here, not on what scrolls: a header or line numbers that stay would stop short of it.
    <div
      ref={root}
      style={{ zoom: tab.zoom }}
      className={cn('group/file p-3', came === 'during' && 'animate-[fresh-in_200ms_var(--panel-ease)]')}
    >
      <View name={file.name} text={text} place={place} asked={asked} zoom={tab.zoom} />
    </div>
  )
})
