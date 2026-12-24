import { useAttachmentTextQuery } from '@app/core/attachments'
import { cn } from '@app/lib/utils'
import type { KeptScroll } from './FileView'
import type { PanelFile, PanelTab } from './panelSlice'
import { PdfPages } from './PdfPages'
import { useOpenPdf, type PdfProblem } from './useOpenPdf'
import { useSourceBytes } from './useSourceBytes'

type Problem = 'lost' | PdfProblem

const messages: Record<Problem, string> = {
  lost: 'The PDF was moved or changed. This is the text the model read.',
  locked: 'This PDF is password-protected.',
  failed: "Couldn't load this file."
}

/** A PDF as its pages, read from the disk; what can't be read is replaced by the text the model read. */
export function PdfView({
  tab,
  file,
  scrolls,
  sliding,
  stored
}: {
  tab: PanelTab
  file: PanelFile
  /** By tab id. */
  scrolls: React.RefObject<Map<number, KeptScroll>>
  /** The panel is on its way in or out. */
  sliding: boolean
  /** The text the model read, to show in place of the pages; null for a file it didn't read. */
  stored: React.ReactNode
}): React.JSX.Element {
  const bytes = useSourceBytes(file.id, tab.reloads)
  const opened = useOpenPdf(bytes)
  // The passage's place is in this text; the pages don't wait for it.
  const { data: text, isError } = useAttachmentTextQuery({ id: file.id }, { skip: file.opened })

  let problem: Problem | null = null
  if (bytes.status === 'lost') problem = file.opened ? 'failed' : 'lost'
  else if (bytes.status === 'failed') problem = 'failed'
  else if (opened && 'problem' in opened) problem = opened.problem
  if (problem) {
    return (
      <>
        <p
          className={cn(
            'px-4.5 py-2.5 text-[13px] select-text',
            // It stays while the text under it is at the passage.
            stored !== null && 'sticky top-0 z-[2] border-b bg-background',
            problem === 'lost' ? 'text-muted-foreground' : 'text-destructive'
          )}
        >
          {messages[problem]}
        </p>
        {stored}
      </>
    )
  }
  if (!opened || !('pdf' in opened)) return <p className="p-4.5 text-muted-foreground">Loading…</p>
  return (
    <PdfPages
      doc={opened.pdf.doc}
      ratio={opened.ratio}
      paused={sliding || opened.bytes !== bytes}
      zoom={tab.zoom}
      text={isError || file.opened ? null : text}
      place={tab.steps[tab.step]?.place ?? null}
      asked={tab.asked}
      tabId={tab.id}
      scrolls={scrolls}
    />
  )
}
