import { useLayoutEffect } from 'react'
import { useAttachmentTextQuery } from '@app/core/attachments'
import { contentId } from './panelFocus'
import type { PanelFile, PanelTab } from './panelSlice'
import { TextView } from './TextView'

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
  /** By tab key. */
  scrolls: React.RefObject<Map<string, KeptScroll>>
}): React.JSX.Element {
  const { data: text, isError } = useAttachmentTextQuery({ id: file.id })
  const { key, asked } = tab
  const ready = text !== undefined && !isError

  // After the view went to its place: a tab that comes back is where it was left, unless a place was asked for since.
  useLayoutEffect(() => {
    const kept = scrolls.current.get(key)
    const content = document.getElementById(contentId)
    if (ready && content && kept?.asked === asked) content.scrollTop = kept.top
  }, [ready, key, asked, scrolls])

  if (isError) return <p className="p-1.5 text-destructive select-text">Couldn&apos;t load this file.</p>
  if (text === undefined) return <p className="p-1.5 text-muted-foreground">Loading…</p>
  return <TextView text={text} place={tab.steps[tab.step]?.place ?? null} asked={asked} />
}
