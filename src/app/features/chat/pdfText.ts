import type { RecognizedPages } from '@app/core/attachments'
import { isPasswordError, openPdf, pageText } from '@app/lib/pdf'
import { sendErrorMessage } from './composerMachine'
import { pageImage } from './pageImage'

export const PDF_MAX_PAGES = 500
export const SCAN_MAX_PAGES = 200

export type PdfText = { ok: true; text: string; warning?: string } | { ok: false; error: string }

export interface PdfReading {
  /** Reads up to 5 page images; `language` is what the answer before named. */
  recognize(pages: Blob[], language: string | undefined, signal?: AbortSignal): Promise<RecognizedPages>
  /** Pages done, of the pages to recognise. */
  onPage?(done: number, of: number): void
  signal?: AbortSignal
}

const MIN_CHARS_PER_PAGE = 20
const GROUP = 5
const STOPPED: PdfText = { ok: false, error: 'Stopped.' }

const countChars = (text: string): number => text.replace(/\s/g, '').length

/** The tail of the read queue: reads run one at a time, so only one document's worker is alive. */
let queue: Promise<unknown> = Promise.resolve()

/** The promise, or a rejection as soon as the signal aborts, whether or not the call behind it listens. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(signal.reason)
    if (signal.aborted) abort()
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

function unsureSentence(numbers: number[]): string {
  if (numbers.length > 5) {
    return `The text of ${numbers.length} pages may be wrong or incomplete; the first is page ${numbers[0]}.`
  }
  const last = numbers[numbers.length - 1]
  const named = numbers.length === 1 ? `page ${last}` : `pages ${numbers.slice(0, -1).join(', ')} and ${last}`
  return `The text of ${named} may be wrong or incomplete.`
}

/**
 * Replaces the text of the pages at `indexes` with the recognised one, and says what it couldn't read and, by page
 * number, what it may have read badly.
 */
async function recognizeScans(
  doc: Awaited<ReturnType<typeof openPdf>>['doc'],
  pages: string[],
  indexes: number[],
  { recognize, onPage, signal }: PdfReading
): Promise<{ failed: boolean; unsure: number[]; rejected?: { error: unknown } }> {
  let failed = false
  const unsure: number[] = []
  let language: string | undefined
  onPage?.(0, indexes.length)
  for (let at = 0; at < indexes.length; at += GROUP) {
    const images: { index: number; image: Blob }[] = []
    for (const index of indexes.slice(at, at + GROUP)) {
      signal?.throwIfAborted()
      try {
        const image = await pageImage(await doc.getPage(index + 1), signal)
        if (image) images.push({ index, image })
      } catch {
        signal?.throwIfAborted()
        failed = true
      }
    }
    signal?.throwIfAborted()
    if (images.length > 0) {
      let answer: RecognizedPages
      try {
        answer = await abortable(
          recognize(
            images.map((i) => i.image),
            language,
            signal
          ),
          signal
        )
      } catch (error) {
        signal?.throwIfAborted()
        return { failed: true, unsure, rejected: { error } }
      }
      language = answer.language || undefined
      images.forEach(({ index }, i) => {
        const found = (answer.texts[i] ?? '').trim()
        if (countChars(found) > countChars(pages[index])) pages[index] = found
      })
      // A position is one of the images sent, not a page.
      unsure.push(...answer.unsure.map((position) => images[position].index + 1))
    }
    onPage?.(Math.min(at + GROUP, indexes.length), indexes.length)
  }
  return { failed, unsure }
}

const isUnavailable = (error: unknown): boolean =>
  (error as { data?: { error?: unknown } } | undefined)?.data?.error === 'ocr_unavailable'

async function read(data: ArrayBuffer, reading: PdfReading): Promise<PdfText> {
  const { signal } = reading
  signal?.throwIfAborted()
  const { doc, close } = await openPdf(data, signal)
  try {
    const count = Math.min(doc.numPages, PDF_MAX_PAGES)
    const pages: string[] = []
    for (let n = 1; n <= count; n++) {
      signal?.throwIfAborted()
      const content = await (await doc.getPage(n)).getTextContent()
      pages.push(pageText(content.items).text)
    }
    const scans = pages.flatMap((page, i) => (countChars(page) < MIN_CHARS_PER_PAGE ? [i] : []))
    const sent = scans.slice(0, SCAN_MAX_PAGES)
    const { failed, unsure, rejected } =
      sent.length > 0 ? await recognizeScans(doc, pages, sent, reading) : { failed: false, unsure: [] }
    signal?.throwIfAborted()
    if (rejected && pages.every((page) => countChars(page) < MIN_CHARS_PER_PAGE)) {
      return { ok: false, error: sendErrorMessage(rejected.error) }
    }
    if (pages.every((page) => countChars(page) === 0))
      return { ok: false, error: 'No text found in this PDF.' }

    const notes: string[] = []
    if (doc.numPages > PDF_MAX_PAGES) {
      notes.push(`Only the first ${PDF_MAX_PAGES} of ${doc.numPages} pages were read.`)
    }
    if (scans.length > SCAN_MAX_PAGES) {
      notes.push(
        `Text recognition read only the first ${SCAN_MAX_PAGES} of ${scans.length} pages without text.`
      )
    }
    if (failed) {
      notes.push(
        rejected && isUnavailable(rejected.error)
          ? 'Some pages have no text. Install a Windows language with text recognition to read them.'
          : "Some pages without text couldn't be read."
      )
    }
    if (unsure.length > 0) notes.push(unsureSentence(unsure))
    let text = pages.map((page, i) => `--- Page ${i + 1} ---\n${page}`).join('\n\n')
    if (notes.length === 0) return { ok: true, text }
    text += `\n\n${notes.map((note) => `(${note})`).join('\n')}`
    return { ok: true, text, warning: notes.join(' ') }
  } finally {
    await close()
  }
}

/** Reads the text of a PDF, one document at a time; never rejects. */
export function readPdfText(data: ArrayBuffer, reading: PdfReading): Promise<PdfText> {
  const { signal } = reading
  let started = false
  const run = queue
    .then(() => {
      started = true
      return read(data, reading)
    })
    .catch((error: unknown): PdfText => {
      if (signal?.aborted) return STOPPED
      return {
        ok: false,
        error: isPasswordError(error) ? 'This PDF is password-protected.' : "This file couldn't be read."
      }
    })
  queue = run
  if (!signal) return run
  // One stopped while it waits its turn answers at once; a started one only after its document is closed.
  const stoppedWaiting = new Promise<PdfText>((resolve) => {
    const stop = (): void => {
      if (!started) resolve(STOPPED)
    }
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })
  return Promise.race([stoppedWaiting, run])
}
