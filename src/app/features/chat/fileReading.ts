// How a picked file becomes what core gets, for the message box and for a project's files. Images are the message box's own.
import type { RecognizedPages } from '@app/core/attachments'
import { sha256 } from '@app/lib/sha256'
import type { Platform } from '@app/platform/platform'
import { readPdfText, type PdfReading } from './pdfText'

const MAX_BYTES = 20 * 1024 * 1024
// Of a PDF only the text goes to core, so its limit is its own.
const MAX_PDF_BYTES = 100 * 1024 * 1024

const isPdf = (file: File): boolean => /\.pdf$/i.test(file.name)

/** Why this file is too large to add, or null. */
export function sizeError(file: File): string | null {
  if (isPdf(file)) {
    return file.size > MAX_PDF_BYTES ? 'This PDF is too large to attach (at most 100 MB).' : null
  }
  return file.size > MAX_BYTES ? 'This file is too large to attach (at most 20 MB).' : null
}

export interface ReadFile {
  blob: Blob
  source?: 'pdf'
  /** The SHA-256 of the picked file's bytes. */
  hash?: () => Promise<string>
  /** What of a PDF wasn't read. */
  warning?: string
}

/** Text recognition by core's route; stopping the reading ends the request. */
export function recognizeBy(
  start: (arg: { pages: Blob[]; language?: string }) => { abort(): void; unwrap(): Promise<RecognizedPages> }
): PdfReading['recognize'] {
  return (pages, language, signal) => {
    const call = start({ pages, language })
    signal?.addEventListener('abort', () => call.abort(), { once: true })
    return call.unwrap()
  }
}

/** Tells core where the file is on disk, so it can be opened again later. Without it the file is still there. */
export async function linkToDisk(
  files: NonNullable<Platform['files']>,
  id: string,
  file: File,
  hash: () => Promise<string>
): Promise<void> {
  try {
    await files.linkSource(id, file, await hash())
  } catch (error) {
    console.error('Could not link an attached file to its place on disk', error)
  }
}

/** A text file as it is, a PDF as its text; a string says why it can't be read. Not for images. */
export async function readForUpload(
  file: File,
  { hashed, ...reading }: PdfReading & { hashed: boolean }
): Promise<ReadFile | string> {
  if (!isPdf(file)) {
    return { blob: file, hash: hashed ? async () => sha256(await file.arrayBuffer()) : undefined }
  }
  const data = await file.arrayBuffer()
  // Before the read: pdf.js moves the buffer to its worker and leaves it empty. A failure waits for who asks for it.
  const hash = hashed ? sha256(data) : undefined
  await hash?.catch(() => undefined)
  const pdf = await readPdfText(data, reading)
  if (!pdf.ok) return pdf.error
  // Stopped after the last page was read: still nothing to upload.
  if (reading.signal?.aborted) return 'Stopped.'
  return {
    blob: new Blob([pdf.text], { type: 'text/plain;charset=utf-8' }),
    source: 'pdf',
    hash: hash && (() => hash),
    warning: pdf.warning
  }
}
