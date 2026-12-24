import { isPasswordError, openPdf, pageText } from '@app/lib/pdf'

export const PDF_MAX_PAGES = 500

export type PdfText = { ok: true; text: string } | { ok: false; error: string }

const SCANNED = "This PDF has no text (it may be scanned). Text recognition isn't supported."
const MIN_CHARS_PER_PAGE = 20

/** The tail of the read queue: reads run one at a time, so only one document's worker is alive. */
let queue: Promise<unknown> = Promise.resolve()

async function read(data: ArrayBuffer): Promise<PdfText> {
  const { doc, close } = await openPdf(data)
  try {
    const count = Math.min(doc.numPages, PDF_MAX_PAGES)
    const pages: string[] = []
    for (let n = 1; n <= count; n++) {
      const content = await (await doc.getPage(n)).getTextContent()
      pages.push(pageText(content.items).text)
    }
    const chars = pages.reduce((sum, page) => sum + page.replace(/\s/g, '').length, 0)
    if (count === 0 || chars / count < MIN_CHARS_PER_PAGE) return { ok: false, error: SCANNED }
    let text = pages.map((page, i) => `--- Page ${i + 1} ---\n${page}`).join('\n\n')
    if (doc.numPages > PDF_MAX_PAGES) {
      text += `\n\n(Only the first ${PDF_MAX_PAGES} of ${doc.numPages} pages were read.)`
    }
    return { ok: true, text }
  } finally {
    await close()
  }
}

/** Reads the text of a PDF, one document at a time; never rejects. */
export function readPdfText(data: ArrayBuffer): Promise<PdfText> {
  const run = queue
    .then(() => read(data))
    .catch((error: unknown): PdfText => ({
      ok: false,
      error: isPasswordError(error) ? 'This PDF is password-protected.' : "This file couldn't be read."
    }))
  queue = run
  return run
}
