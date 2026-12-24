import { useEffect, useState } from 'react'
import { useAttachmentTextQuery } from '@app/core/attachments'
import { isPasswordError, openPdf, type OpenPdf } from '@app/lib/pdf'
import { cn } from '@app/lib/utils'
import type { KeptScroll } from './FileView'
import type { PanelFile, PanelTab } from './panelSlice'
import { PdfPages } from './PdfPages'
import { useSourceBytes, type SourceBytes } from './useSourceBytes'

type Problem = 'lost' | 'locked' | 'failed'

interface Opened {
  /** The content it was made of. */
  bytes: SourceBytes
  pdf: OpenPdf
  /** The first page's height by its width. */
  ratio: number
}

/** An A4 page's, for a first page that can't be read. */
const usualRatio = 297 / 210

const messages: Record<Problem, string> = {
  lost: 'The PDF was moved or changed. This is the text the model read.',
  locked: 'This PDF is password-protected.',
  failed: "Couldn't load this file."
}

async function firstRatio({ doc }: OpenPdf): Promise<number> {
  try {
    const { width, height } = (await doc.getPage(1)).getViewport({ scale: 1 })
    return height / width
  } catch {
    return usualRatio
  }
}

/** Opens the content as a PDF; the one before stays until the next is open, but is closed by then. */
function useOpenPdf(bytes: SourceBytes): Opened | { bytes: SourceBytes; problem: Problem } | null {
  const [opened, setOpened] = useState<ReturnType<typeof useOpenPdf>>(null)

  useEffect(() => {
    if (bytes.status !== 'ok') return
    const leaving = new AbortController()
    const { signal } = leaving
    let pdf: OpenPdf | undefined
    const close = (): void => {
      pdf?.close().catch((error: unknown) => console.error('Could not close a PDF', error))
    }
    const open = async (): Promise<void> => {
      pdf = await openPdf(bytes.data, signal)
      // It was left while the document came: the cleanup had nothing to close yet.
      if (signal.aborted) return close()
      if (pdf.doc.numPages < 1) throw new Error('The PDF has no pages')
      const ratio = await firstRatio(pdf)
      if (!signal.aborted) setOpened({ bytes, pdf, ratio })
    }
    open().catch((error: unknown) => {
      if (signal.aborted) return
      if (!isPasswordError(error)) console.error('Could not open a PDF', error)
      close()
      setOpened({ bytes, problem: isPasswordError(error) ? 'locked' : 'failed' })
    })
    return () => {
      leaving.abort()
      close()
    }
  }, [bytes])

  return opened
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
