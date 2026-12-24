import { useEffect, useState } from 'react'
import { isPasswordError, openPdf, type OpenPdf } from '@app/lib/pdf'
import type { SourceBytes } from './useSourceBytes'

export interface OpenedPdf {
  /** The content it was made of. */
  bytes: SourceBytes
  pdf: OpenPdf
  /** The first page's height by its width. */
  ratio: number
}

export type PdfProblem = 'locked' | 'failed'

/** An A4 page's, for a first page that can't be read. */
const usualRatio = 297 / 210

async function firstRatio({ doc }: OpenPdf): Promise<number> {
  try {
    const { width, height } = (await doc.getPage(1)).getViewport({ scale: 1 })
    return height / width
  } catch {
    return usualRatio
  }
}

/** Opens the content as a PDF; the one before stays until the next is open, but is closed by then. */
export function useOpenPdf(
  bytes: SourceBytes
): OpenedPdf | { bytes: SourceBytes; problem: PdfProblem } | null {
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
