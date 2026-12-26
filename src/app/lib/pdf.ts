// The one place that opens PDFs: they come from anywhere, so what pdf.js may do with them is decided here.
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

/** How long a document gets to close by itself before its worker is ended. */
const closeTimeout = 1000

export interface OpenPdf {
  doc: PDFDocumentProxy
  /** Ends the document's worker too. */
  close(): Promise<void>
}

/**
 * Opens a PDF and takes its buffer. Rejects with pdf.js's error, once the document is closed again; `signal` closes one
 * that is still opening.
 */
export async function openPdf(data: ArrayBuffer, signal?: AbortSignal): Promise<OpenPdf> {
  // Loaded here, never at the top of the file, so pdf.js stays out of the startup bundle.
  const pdfjs = await import('pdfjs-dist')
  signal?.throwIfAborted()
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  // Put there by scripts/pdfAssets.mjs.
  const assets = (folder: string): string => new URL(`pdfjs/${folder}/`, document.baseURI).href
  const worker = new pdfjs.PDFWorker()
  // pdf.js 6 dropped isEvalSupported from its types; passing it keeps eval off should a build still read it (CSP has no
  // 'unsafe-eval' either way).
  const params = {
    data: new Uint8Array(data),
    worker,
    isEvalSupported: false,
    enableXfa: false,
    // The CSP blocks WebAssembly. JBIG2, fax and JPEG 2000 images are read by the JavaScript files under wasmUrl instead.
    useWasm: false,
    wasmUrl: assets('wasm'),
    maxImageSize: 64 * 1024 * 1024,
    cMapUrl: assets('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assets('standard_fonts')
  }
  const task = pdfjs.getDocument(params)

  let closing: Promise<void> | undefined
  const close = (): Promise<void> => {
    closing ??= new Promise<void>((resolve, reject) => {
      // A worker that is stuck in a page never answers.
      const timer = setTimeout(resolve, closeTimeout)
      task
        .destroy()
        .then(resolve, reject)
        .finally(() => clearTimeout(timer))
    }).finally(() => worker.destroy())
    return closing
  }
  const aborted = new Promise<never>((_resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  try {
    return { doc: await Promise.race([task.promise, aborted]), close }
  } catch (error) {
    await close()
    throw error
  }
}

export function isPasswordError(error: unknown): boolean {
  return error instanceof Error && error.name === 'PasswordException'
}

/** A page's text as it is stored, and where each part of it is among the page's items. */
export function pageText(items: readonly (TextItem | TextMarkedContent)[]): {
  text: string
  /** The parts of the items that make up a stretch of the text; `item` counts only items with text, as TextLayer does. */
  itemsIn(from: number, to: number): { item: number; from: number; to: number }[]
} {
  let raw = ''
  const starts: number[] = []
  const lengths: number[] = []
  for (const item of items) {
    if (!('str' in item)) continue
    starts.push(raw.length)
    lengths.push(item.str.length)
    raw += item.str + (item.hasEOL ? '\n' : '')
  }
  // Some PDFs map their space glyph to U+FFFF, which is no character at all, and parts of formulas to NUL, by which core
  // tells a binary file.
  const spaced = raw.replaceAll('\uffff', ' ').replaceAll('\0', ' ')
  const cut = spaced.length - spaced.trimStart().length
  return {
    text: spaced.trim(),
    itemsIn: (from, to) =>
      starts.flatMap((start, item) => {
        const first = Math.max(0, from + cut - start)
        const last = Math.min(lengths[item], to + cut - start)
        return first < last ? [{ item, from: first, to: last }] : []
      })
  }
}
