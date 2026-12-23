import { useLayoutEffect } from 'react'
import { useAttachmentTextQuery } from '@app/core/attachments'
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
export function FileView({
  tab,
  file,
  scrolls
}: {
  tab: PanelTab
  file: PanelFile
  /** By tab id. */
  scrolls: React.RefObject<Map<number, KeptScroll>>
}): React.JSX.Element {
  const { data: text, isError } = useAttachmentTextQuery({ id: file.id })
  const { id, asked } = tab
  const View = views[fileKind(file.name)]
  const ready = text !== undefined && !isError

  // After the view went to its place: a tab that comes back is where it was left, unless a place was asked for since.
  useLayoutEffect(() => {
    const kept = scrolls.current.get(id)
    const content = document.getElementById(contentId)
    if (ready && content && kept?.asked === asked) content.scrollTop = kept.top
  }, [ready, id, asked, scrolls])

  if (isError) return <p className="p-4.5 text-destructive select-text">Couldn&apos;t load this file.</p>
  if (text === undefined) return <p className="p-4.5 text-muted-foreground">Loading…</p>
  const place = tab.steps[tab.step]?.place ?? null
  return (
    // The space around the file is here, not on what scrolls: a header or line numbers that stay would stop short of it.
    <div style={{ zoom: tab.zoom }} className="p-3">
      <View name={file.name} text={text} place={place} asked={asked} zoom={tab.zoom} />
    </div>
  )
}
