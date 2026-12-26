import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api'
import { isPasswordError, openPdf, pageText } from '@app/lib/pdf'
import { fakePdfjs } from '../../fakePdfjs'

const pdf = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof fakePdfjs> }))
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  get PDFWorker() {
    return pdf.current.module.PDFWorker
  },
  getDocument: (params: unknown) => pdf.current.module.getDocument(params)
}))

beforeEach(() => {
  pdf.current = fakePdfjs()
})

describe('openPdf', () => {
  it('opens a document without eval, forms and WebAssembly, with limits and the bundled files', async () => {
    pdf.current.next([[{ str: 'One', hasEOL: false }]])

    const { doc, close } = await openPdf(new ArrayBuffer(4))

    expect(doc.numPages).toBe(1)
    const under = (folder: string): string => new URL(`pdfjs/${folder}/`, document.baseURI).href
    expect(pdf.current.calls).toEqual([
      expect.objectContaining({
        data: new Uint8Array(4),
        isEvalSupported: false,
        enableXfa: false,
        useWasm: false,
        maxImageSize: 64 * 1024 * 1024,
        cMapPacked: true,
        cMapUrl: under('cmaps'),
        standardFontDataUrl: under('standard_fonts'),
        wasmUrl: under('wasm')
      })
    ])

    await close()
    await close()
    expect([pdf.current.destroyed, pdf.current.workersEnded]).toEqual([1, 1])
  })

  it.each([
    ['PasswordException', true],
    ['InvalidPDFException', false]
  ] as const)('rejects with %s, closed', async (name, password) => {
    pdf.current.next({ error: name })

    const error: unknown = await openPdf(new ArrayBuffer(4)).catch((reason: unknown) => reason)

    expect(error).toMatchObject({ name })
    expect(isPasswordError(error)).toBe(password)
    expect([pdf.current.destroyed, pdf.current.workersEnded]).toEqual([1, 1])
  })

  describe('with a worker that is stuck', () => {
    beforeEach(() => void vi.useFakeTimers())
    afterEach(() => void vi.useRealTimers())

    it('ends it when the opening is given up', async () => {
      pdf.current.stuck = true
      const given = new AbortController()
      const opening = openPdf(new ArrayBuffer(4), given.signal).catch((reason: unknown) => reason)
      await vi.waitFor(() => expect(pdf.current.calls).toHaveLength(1))

      given.abort(new Error('closed'))
      await vi.runAllTimersAsync()

      expect(await opening).toEqual(new Error('closed'))
      expect(pdf.current.workersEnded).toBe(1)
    })
  })
})

describe('pageText', () => {
  const item = (str: string, hasEOL = false): TextItem => ({ str, hasEOL }) as TextItem
  const mark = { type: 'beginMarkedContent' } as TextMarkedContent
  // The page starts and ends with white space, and marked content is no item with text.
  const items = [mark, item('  '), item(' Coolant\uffffis', true), item(''), mark, item('kept cold. ', true)]
  const strings = items.flatMap((one) => ('str' in one ? [one.str] : []))
  const page = pageText(items)
  /** What the items hold at a stretch of the text. */
  const sliced = (from: number, to: number): string[] =>
    page.itemsIn(from, to).map((part) => strings[part.item].slice(part.from, part.to))

  it('reads NUL as a space, one for one, as core takes text with one for a binary file', () => {
    const odd = pageText([item('(\0pi\0)')])
    expect(odd.text).toBe('( pi )')
    expect(odd.itemsIn(2, 4)).toEqual([{ item: 0, from: 2, to: 4 }])
  })

  it('joins the items, ends lines, reads U+FFFF as a space and trims', () => {
    expect(page.text).toBe('Coolant is\nkept cold.')
  })

  it.each([
    ['Coolant', ['Coolant']],
    ['ant is', ['ant\uffffis']],
    ['is\nkept', ['is', 'kept']],
    ['\n', []],
    ['cold.', ['cold.']],
    ['Coolant is\nkept cold.', ['Coolant\uffffis', 'kept cold.']]
  ])('finds %j among the items', (stretch, expected) => {
    const from = page.text.indexOf(stretch)
    expect(sliced(from, from + stretch.length)).toEqual(expected)
  })

  it('counts only the items with text', () => {
    expect(page.itemsIn(0, 1)).toEqual([{ item: 1, from: 1, to: 2 }])
  })
})
