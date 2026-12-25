import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PDF_MAX_PAGES, readPdfText, type PdfReading, type PdfText } from '@app/features/chat/pdfText'
import { fakePdfjs, type FakePdfItem } from '../../../fakePdfjs'

const pdf = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof fakePdfjs> }))
// Seen at each getDocument call: the worker URL set so far and how many documents were destroyed.
const seen = vi.hoisted(() => ({ workerSrc: [] as string[], destroyed: [] as number[] }))

// The pages drawn, by page number; `blank` ones are all white, `broken` ones fail.
const drawn = vi.hoisted(() => ({ blank: new Set<number>(), broken: new Set<number>() }))

vi.mock('@app/features/chat/pageImage', () => ({
  pageImage: async (page: { number: number }) => {
    if (drawn.broken.has(page.number)) throw new Error('no drawing')
    return drawn.blank.has(page.number) ? null : new Blob([String(page.number)])
  }
}))

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {
    get workerSrc() {
      return pdf.current.module.GlobalWorkerOptions.workerSrc
    },
    set workerSrc(value: string) {
      pdf.current.module.GlobalWorkerOptions.workerSrc = value
    }
  },
  get PDFWorker() {
    return pdf.current.module.PDFWorker
  },
  getDocument(params: unknown) {
    seen.workerSrc.push(pdf.current.module.GlobalWorkerOptions.workerSrc)
    seen.destroyed.push(pdf.current.destroyed)
    const task = pdf.current.module.getDocument(params) as {
      promise: Promise<{ getPage(n: number): Promise<object> }>
      destroy(): Promise<void>
    }
    // The mocked pageImage is told which page it gets.
    return {
      destroy: task.destroy,
      promise: task.promise.then((doc) => ({
        ...doc,
        getPage: async (n: number) => Object.assign(await doc.getPage(n), { number: n })
      }))
    }
  }
}))

const data = new ArrayBuffer(4)
const line = (str: string): FakePdfItem => ({ str, hasEOL: true })
const pageOf = (chars: number): FakePdfItem[] => [{ str: 'x'.repeat(chars), hasEOL: false }]

/** The page numbers of each call, as the mocked images carry them. */
let calls: { pages: number[]; language: string | undefined }[]
let answer: (
  call: number,
  pages: number[]
) => Promise<{ texts: string[]; language: string; unsure?: number[] }>
let progress: [number, number][]

const reading = (signal?: AbortSignal): PdfReading => ({
  signal,
  onPage: (done, of) => progress.push([done, of]),
  recognize: async (images, language) => {
    const pages = await Promise.all(images.map(async (image) => Number(await image.text())))
    calls.push({ pages, language })
    return { unsure: [], ...(await answer(calls.length, pages)) }
  }
})
const read = (signal?: AbortSignal): Promise<PdfText> => readPdfText(data, reading(signal))

const scan: FakePdfItem[] = []
const scanned = (count: number): FakePdfItem[][] => Array.from({ length: count }, () => scan)
const recognised = (n: number): string => `recognised text of page number ${n}`
const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)
const textOf = (result: PdfText): string => (result.ok ? result.text : '')
const coreError = (error: string, message: string): object => ({ status: 422, data: { error, message } })

beforeEach(() => {
  calls = []
  progress = []
  answer = async (_, pages) => ({ texts: pages.map(recognised), language: '' })
  drawn.blank.clear()
  drawn.broken.clear()
  pdf.current = fakePdfjs()
  seen.workerSrc = []
  seen.destroyed = []
})

describe('readPdfText', () => {
  it('marks each page and joins them with a blank line', async () => {
    pdf.current.next([[line('Hello world, first page.')], [line('Second page is here too.')]])
    expect(await read()).toEqual({
      ok: true,
      text: '--- Page 1 ---\nHello world, first page.\n\n--- Page 2 ---\nSecond page is here too.'
    })
  })

  it('ends a line at an item with an end of line, runs the others on, and trims the page', async () => {
    pdf.current.next([
      [
        { str: '  Title', hasEOL: true },
        { str: 'some words ', hasEOL: false },
        { str: 'run on', hasEOL: false },
        { str: ' then more text here', hasEOL: true }
      ]
    ])
    expect(await read()).toEqual({
      ok: true,
      text: '--- Page 1 ---\nTitle\nsome words run on then more text here'
    })
  })

  it('reads U+FFFF, which some PDFs have between words, as a space', async () => {
    pdf.current.next([[line('Coolant\uffffis\uffffcirculated\uffffthrough\uffffit.\uffff')]])
    expect(await read()).toEqual({
      ok: true,
      text: '--- Page 1 ---\nCoolant is circulated through it.'
    })
  })

  it('does not count U+FFFF as text of a page', async () => {
    pdf.current.next([[line('\uffff'.repeat(30))]])
    drawn.blank.add(1)
    expect(await read()).toEqual({ ok: false, error: 'No text found in this PDF.' })
  })

  it('reads at most 500 pages and says so', async () => {
    pdf.current.next(Array.from({ length: PDF_MAX_PAGES + 1 }, () => pageOf(30)))
    const result = await read()
    expect(pdf.current.pagesRead[0]).toHaveLength(500)
    expect(textOf(result).endsWith('\n\n(Only the first 500 of 501 pages were read.)')).toBe(true)
    expect(result).toMatchObject({ warning: 'Only the first 500 of 501 pages were read.' })
    expect(calls).toEqual([])
  })

  it.each([
    [19, [[1, 2]]],
    [20, []]
  ])('pages of %i characters are sent to recognition as %j', async (chars, sent) => {
    pdf.current.next([pageOf(chars), pageOf(chars)])
    answer = async () => ({ texts: ['', ''], language: '' })
    const result = await read()
    expect(calls.map((c) => c.pages)).toEqual(sent)
    expect(result).toEqual({
      ok: true,
      text: `--- Page 1 ---\n${'x'.repeat(chars)}\n\n--- Page 2 ---\n${'x'.repeat(chars)}`
    })
  })

  it('finds no text in a PDF with no pages', async () => {
    pdf.current.next([])
    expect(await read()).toEqual({ ok: false, error: 'No text found in this PDF.' })
    expect(calls).toEqual([])
  })

  it('sends only the page without text and puts its text under its number', async () => {
    pdf.current.next([[line('the first page has its own text')], scan, [line('and so has the third page')]])
    answer = async () => ({ texts: ['  what the second page says  '], language: '' })
    expect(await read()).toEqual({
      ok: true,
      text: '--- Page 1 ---\nthe first page has its own text\n\n--- Page 2 ---\nwhat the second page says\n\n--- Page 3 ---\nand so has the third page'
    })
    expect(calls.map((c) => c.pages)).toEqual([[2]])
  })

  it('reads 12 scanned pages in groups of 5 and passes a language on', async () => {
    pdf.current.next(scanned(12))
    answer = async (call, pages) => ({ texts: pages.map(recognised), language: call === 1 ? 'ro-RO' : '' })
    await read()
    expect(calls).toEqual([
      { pages: range(1, 5), language: undefined },
      { pages: range(6, 10), language: 'ro-RO' },
      { pages: range(11, 12), language: undefined }
    ])
    expect(progress).toEqual([
      [0, 12],
      [5, 12],
      [10, 12],
      [12, 12]
    ])
  })

  it("doesn't send a white page, and keeps a page's own text when recognition gives less", async () => {
    pdf.current.next([scan, [line('Chapter 3')]])
    drawn.blank.add(1)
    answer = async () => ({ texts: ['Ch'], language: '' })
    expect(await read()).toEqual({ ok: true, text: '--- Page 1 ---\n\n\n--- Page 2 ---\nChapter 3' })
    expect(calls.map((c) => c.pages)).toEqual([[2]])
  })

  it('recognises at most 200 pages and says so', async () => {
    pdf.current.next(scanned(201))
    const result = await read()
    const sentence = 'Text recognition read only the first 200 of 201 pages without text.'
    expect(calls.flatMap((c) => c.pages)).toEqual(range(1, 200))
    expect(textOf(result).endsWith(`--- Page 201 ---\n\n\n(${sentence})`)).toBe(true)
    expect(result).toMatchObject({ warning: sentence })
  })

  it('keeps what was read before a rejected group, with a warning', async () => {
    pdf.current.next(scanned(12))
    answer = async (call, pages) => {
      if (call === 2) throw coreError('ocr_failed', 'Windows broke.')
      return { texts: pages.map(recognised), language: '' }
    }
    const result = await read()
    const sentence = "Some pages without text couldn't be read."
    expect(calls).toHaveLength(2)
    expect(textOf(result)).toContain(`--- Page 5 ---\n${recognised(5)}`)
    expect(textOf(result)).toContain('--- Page 6 ---\n\n')
    expect(textOf(result).endsWith(`\n\n(${sentence})`)).toBe(true)
    expect(result).toMatchObject({ warning: sentence })
  })

  it("gives core's message when recognition is rejected and nothing else was read", async () => {
    pdf.current.next(scanned(2))
    answer = async () => {
      throw coreError('ocr_unavailable', 'Install a Windows language with text recognition.')
    }
    expect(await read()).toEqual({ ok: false, error: 'Install a Windows language with text recognition.' })
  })

  it('says to install a language when a PDF with text has scanned pages', async () => {
    pdf.current.next([[line('this page has plenty of its own text')], scan])
    answer = async () => {
      throw coreError('ocr_unavailable', 'Install a Windows language with text recognition.')
    }
    expect(await read()).toMatchObject({
      ok: true,
      warning: 'Some pages have no text. Install a Windows language with text recognition to read them.'
    })
  })

  it('reads the other pages when one cannot be drawn, with a warning', async () => {
    pdf.current.next(scanned(3))
    drawn.broken.add(2)
    const result = await read()
    expect(calls.map((c) => c.pages)).toEqual([[1, 3]])
    expect(textOf(result)).toContain(`--- Page 3 ---\n${recognised(3)}`)
    expect(result).toMatchObject({ warning: "Some pages without text couldn't be read." })
  })

  const unsureAnswer =
    (...unsure: number[][]) =>
    async (call: number, pages: number[]) => ({
      texts: pages.map(recognised),
      language: '',
      unsure: unsure[call - 1] ?? []
    })

  it('names a page read badly at the end of the text and in the warning', async () => {
    pdf.current.next(scanned(3))
    answer = unsureAnswer([2])
    const result = await read()
    const sentence = 'The text of page 3 may be wrong or incomplete.'
    expect(textOf(result).endsWith(`\n\n(${sentence})`)).toBe(true)
    expect(result).toMatchObject({ warning: sentence })
  })

  it('numbers the pages of the PDF, not the images sent, after the other notes', async () => {
    const own = [line('this page has plenty of its own text')]
    pdf.current.next([own, scan, scan, scan, scan, scan])
    drawn.blank.add(3)
    drawn.broken.add(5)
    answer = unsureAnswer([1, 2])
    const result = await read()
    const failed = "Some pages without text couldn't be read."
    const unsure = 'The text of pages 4 and 6 may be wrong or incomplete.'
    expect(calls.map((c) => c.pages)).toEqual([[2, 4, 6]])
    expect(textOf(result).endsWith(`(${failed})\n(${unsure})`)).toBe(true)
    expect(result).toMatchObject({ warning: `${failed} ${unsure}` })
  })

  it('adds up the pages of several groups', async () => {
    pdf.current.next(scanned(12))
    answer = unsureAnswer([4], [0])
    expect(await read()).toMatchObject({
      warning: 'The text of pages 5 and 6 may be wrong or incomplete.'
    })
  })

  it.each([
    [[[0, 1, 2]], 'The text of pages 1, 2 and 3 may be wrong or incomplete.'],
    [[[0, 1, 2, 3, 4], []], 'The text of pages 1, 2, 3, 4 and 5 may be wrong or incomplete.'],
    [[[0, 1, 2, 3, 4], [0]], 'The text of 6 pages may be wrong or incomplete; the first is page 1.']
  ])('names the unsure positions %j of 7 scans', async (unsure, warning) => {
    pdf.current.next(scanned(7))
    answer = unsureAnswer(...unsure)
    expect(await read()).toMatchObject({ warning })
  })

  it('keeps the pages named before a rejected group', async () => {
    pdf.current.next(scanned(12))
    answer = async (call, pages) => {
      if (call === 2) throw coreError('ocr_failed', 'Windows broke.')
      return { texts: pages.map(recognised), language: '', unsure: [0] }
    }
    const result = await read()
    const failed = "Some pages without text couldn't be read."
    const unsure = 'The text of page 1 may be wrong or incomplete.'
    expect(textOf(result).endsWith(`(${failed})\n(${unsure})`)).toBe(true)
    expect(result).toMatchObject({ warning: `${failed} ${unsure}` })
  })

  it('names a page that keeps its own few characters', async () => {
    pdf.current.next([[line('Chapter 3')]])
    answer = async () => ({ texts: ['Ch'], language: '', unsure: [0] })
    const sentence = 'The text of page 1 may be wrong or incomplete.'
    expect(await read()).toEqual({
      ok: true,
      text: `--- Page 1 ---\nChapter 3\n\n(${sentence})`,
      warning: sentence
    })
  })

  it('says no text was found, also when the page is unsure', async () => {
    pdf.current.next(scanned(1))
    answer = async () => ({ texts: [''], language: '', unsure: [0] })
    expect(await read()).toEqual({ ok: false, error: 'No text found in this PDF.' })
  })

  it('stops between groups: no further call, the document closed', async () => {
    const stop = new AbortController()
    pdf.current.next(scanned(12))
    const result = await readPdfText(data, {
      ...reading(stop.signal),
      onPage: (done) => {
        if (done === 5) stop.abort()
      }
    })
    expect(result).toEqual({ ok: false, error: 'Stopped.' })
    expect(calls).toHaveLength(1)
    expect(pdf.current.destroyed).toBe(1)
  })

  it('stops during a call: no further call, the document closed', async () => {
    const stop = new AbortController()
    pdf.current.next(scanned(12))
    answer = () => new Promise(() => undefined)
    const running = read(stop.signal)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    stop.abort()
    expect(await running).toEqual({ ok: false, error: 'Stopped.' })
    expect(calls).toHaveLength(1)
    expect(pdf.current.destroyed).toBe(1)
  })

  it('stops while queued: answers at once and never opens its document', async () => {
    const first = new AbortController()
    const second = new AbortController()
    pdf.current.next(scanned(1))
    answer = () => new Promise(() => undefined)
    const running = read(first.signal)
    const queued = read(second.signal)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    second.abort()
    expect(await queued).toEqual({ ok: false, error: 'Stopped.' })
    first.abort()
    await running
    // A later read proves the queue has passed the stopped one.
    pdf.current.next([pageOf(30)])
    await read()
    expect(pdf.current.calls).toHaveLength(2)
    expect(calls).toHaveLength(1)
  })

  it.each([
    ['PasswordException', 'This PDF is password-protected.'],
    ['InvalidPDFException', "This file couldn't be read."]
  ] as const)('%s gives its plain message', async (name, error) => {
    pdf.current.next({ error: name })
    expect(await read()).toEqual({ ok: false, error })
  })

  it('opens the document without eval, after the worker is set', async () => {
    pdf.current.next([pageOf(30)])
    await read()
    expect(pdf.current.calls).toEqual([
      expect.objectContaining({ data: expect.any(Uint8Array), isEvalSupported: false })
    ])
    expect(seen.workerSrc[0]).not.toBe('')
  })

  it('starts a second read only after the first document is destroyed', async () => {
    pdf.current.next([pageOf(30)])
    const first = read()
    const second = read()
    await Promise.all([first, second])
    expect(seen.destroyed).toEqual([0, 1])
  })

  it('destroys the document after a success and after a failure', async () => {
    pdf.current.next([pageOf(30)])
    await read()
    expect(pdf.current.destroyed).toBe(1)
    pdf.current.next({ error: 'InvalidPDFException' })
    await read()
    expect(pdf.current.destroyed).toBe(2)
  })
})
