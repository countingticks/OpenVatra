import { act, screen, within } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SidePanel } from '@app/features/panel'
import {
  fileShown,
  panelClosed,
  panelToggled,
  reloaded,
  zoomed,
  type PanelPlace
} from '@app/features/panel/panelSlice'
import { fakePdfjs, type FakePdfItem } from '../../../fakePdfjs'
import { renderWithStore } from '../../../renderWithStore'

const pdf = vi.hoisted(() => ({ current: null as unknown as ReturnType<typeof fakePdfjs> }))
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  get PDFWorker() {
    return pdf.current.module.PDFWorker
  },
  get TextLayer() {
    return pdf.current.module.TextLayer
  },
  getDocument: (params: unknown) => pdf.current.module.getDocument(params)
}))

const chat = 'c1'
const key = 'a1'
const content = `/api/sources/${key}/content`

type Shown = ReturnType<typeof renderWithStore>

const pagesOf = (count: number): FakePdfItem[][] =>
  Array.from({ length: count }, (_, i) => [{ str: `Text of page ${i + 1}.`, hasEOL: false }])

/** Lets the time go by, in steps: React renders at the end of each. */
async function pass(ms = 100): Promise<void> {
  const step = Math.max(10, ms / 50)
  for (let gone = 0; gone < ms; gone += step) await act(() => vi.advanceTimersByTimeAsync(step))
}

/** The panel with a PDF, once it is in its place. The view is 1000px high; a page is 600px wide and 900 high. */
async function show(
  text: { status?: number; body: unknown } = { body: 'The text it read' },
  place: PanelPlace | null = null
): Promise<Shown> {
  const shown = renderWithStore(
    <SidePanel
      chat={chat}
      toggle={createRef()}
      besideRing={false}
      sidebarWidth={224}
      sidebarResizing={false}
    />
  )
  shown.coreHttp.respond('GET', content, () => ({ body: 'the bytes' }))
  shown.coreHttp.respond('GET', `/api/attachments/${key}/content`, () => text)
  await pass()
  ask(shown, place)
  return shown
}
const ask = ({ store }: Shown, place: PanelPlace | null, opened = false): void => {
  const file = { id: key, name: 'manual.pdf', pdf: true, opened }
  act(() => void store.dispatch(fileShown({ chat, file, place })))
}

const view = (): HTMLElement => screen.getByRole('tabpanel')
const scrollBy = async (top: number): Promise<void> => {
  act(() => {
    view().scrollTop = top
    view().dispatchEvent(new Event('scroll'))
  })
  await pass()
}
const page = (number: number, of = 40): HTMLElement =>
  screen.getByRole('group', { name: `Page ${number} of ${of}` })
/** The numbers of the pages that have a canvas. */
const drawn = (): number[] =>
  screen.getAllByRole('group').flatMap((one, i) => (one.querySelector('canvas') ? [i + 1] : []))
const drawings = (): string[] => pdf.current.drawings.map((one) => `${one.page} ${one.state}`)

beforeEach(() => {
  vi.useFakeTimers()
  pdf.current = fakePdfjs()
  pdf.current.next(pagesOf(40))
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(624)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(1000)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a PDF in the panel', () => {
  it('has a place for every page and draws only those near the view', async () => {
    await show()
    await pass(500)

    expect(screen.getAllByRole('group')).toHaveLength(40)
    // The first two are in view, the third is less than a height away.
    expect(drawn()).toEqual([1, 2, 3])
    expect(page(1).querySelector('canvas')).toHaveProperty('width', 600)
    expect(within(page(1)).getByText('Text of page 1.')).toBeInTheDocument()
  })

  it('draws other pages when it is scrolled, those in view first, and frees the far ones', async () => {
    await show()
    await pass(500)
    const [first] = pdf.current.drawings

    // The tenth page is at the top.
    await scrollBy(12 + 9 * 910)
    await pass(500)

    expect(drawn()).toEqual([8, 9, 10, 11, 12])
    expect(drawings().slice(3)).toEqual(['10 done', '11 done', '8 done', '9 done', '12 done'])
    expect(first.canvas.width).toBe(0)
  })

  it('draws one page at a time, and drops a drawing that is no longer needed', async () => {
    pdf.current.byHand = true
    await show()
    await pass(500)
    expect(drawings()).toEqual(['1 drawing'])

    pdf.current.drawings[0].finish()
    await pass()
    expect(drawings()).toEqual(['1 done', '2 drawing'])

    await scrollBy(12 + 19 * 910)
    expect(drawings()).toEqual(['1 done', '2 cancelled', '20 drawing'])
    expect(pdf.current.drawings[1].canvas.width).toBe(0)
  })

  it('gives a page 20 s, then goes on with the next and tries it again only for another zoom', async () => {
    pdf.current.byHand = true
    const { store } = await show()
    await pass(500)

    await pass(19_000)
    expect(drawings()).toEqual(['1 drawing'])
    await pass(1_000)
    expect(within(page(1)).getByText("Couldn't draw this page.")).toBeInTheDocument()
    expect(drawings()).toEqual(['1 cancelled', '2 drawing'])

    pdf.current.byHand = false
    pdf.current.drawings[1].finish()
    await pass()
    expect(drawn()).toEqual([2, 3])
    await scrollBy(20_000)
    await scrollBy(0)
    expect(pdf.current.drawings.filter((one) => one.page === 1)).toHaveLength(1)
    expect(within(page(1)).getByText("Couldn't draw this page.")).toBeInTheDocument()

    act(() => void store.dispatch(zoomed({ chat, key, zoom: 1.25 })))
    await pass(500)
    expect(drawn()).toContain(1)
    expect(screen.queryByText("Couldn't draw this page.")).toBeNull()
  })

  it('draws again 150 ms after the last change of the zoom, and keeps the page in view', async () => {
    const { store } = await show()
    await pass(500)
    await scrollBy(12 + 9 * 910)
    await pass(500)
    const before = pdf.current.drawings.length
    const old = page(10).querySelector('canvas')
    const zoom = (to: number): void => act(() => void store.dispatch(zoomed({ chat, key, zoom: to })))

    zoom(1.5)
    await pass(100)
    zoom(2)
    await pass(100)
    expect(pdf.current.drawings).toHaveLength(before)
    expect(page(10)).toHaveStyle({ width: '1200px', height: '1800px' })
    expect(page(10).querySelector('canvas')).toBe(old)
    // A third down the view of 1000px stays where it is on the tenth page.
    expect(view().scrollTop).toBeCloseTo(12 + 9 * 1810 + 2 * (1000 / 3) - 1000 / 3)

    await pass(100)
    expect(page(10).querySelector('canvas')).toHaveProperty('width', 1200)
    expect(old).toHaveProperty('width', 0)
  })

  it("draws again when the screen's pixels change, and not at a resize that leaves them", async () => {
    const ratio = window.devicePixelRatio
    const become = (value: number): void => {
      Object.defineProperty(window, 'devicePixelRatio', { value, configurable: true })
      act(() => void window.dispatchEvent(new Event('resize')))
    }
    try {
      await show()
      await pass(500)
      expect(page(1).querySelector('canvas')).toHaveProperty('width', 600)

      become(1.5)
      await pass(100)
      expect(page(1).querySelector('canvas')).toHaveProperty('width', 600)
      await pass(500)
      expect(page(1).querySelector('canvas')).toHaveProperty('width', 900)

      const before = pdf.current.drawings.length
      become(1.5)
      await pass(500)
      expect(pdf.current.drawings).toHaveLength(before)
    } finally {
      become(ratio)
    }
  })

  it('a new width of the panel is on the pages at once', async () => {
    const watching = new Set<() => void>()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private readonly callback: () => void) {}
        observe = (): void => void watching.add(this.callback)
        unobserve = (): void => void watching.delete(this.callback)
        disconnect = (): void => void watching.delete(this.callback)
      }
    )
    await show()
    await pass(500)
    expect(page(1)).toHaveStyle({ width: '600px' })

    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(424)
    // Not in act, which would draw what waits as well: the browser paints right after the callback.
    for (const callback of [...watching]) callback()

    expect(page(1)).toHaveStyle({ width: '400px', height: '600px' })
  })

  it('moves the scroll with a page above the view that has another height', async () => {
    pdf.current.next(pagesOf(40), { 9: 2 })
    await show()
    await pass(500)

    await scrollBy(12 + 9 * 910)
    await pass(500)

    // The ninth is 1200px high, not 900.
    expect(page(9)).toHaveStyle({ height: '1200px' })
    expect(view().scrollTop).toBeCloseTo(12 + 9 * 910 + 300)
  })

  it('reads the file again on Reload and keeps the place', async () => {
    const { store } = await show()
    await pass(500)
    await scrollBy(12 + 9 * 910)
    await pass(500)

    act(() => void store.dispatch(reloaded({ chat, key })))
    await pass(500)

    expect(pdf.current.calls).toHaveLength(2)
    expect(pdf.current.destroyed).toBe(1)
    expect(view().scrollTop).toBe(12 + 9 * 910)
    expect(drawn()).toEqual([8, 9, 10, 11, 12])
  })

  it.each([
    ['404 source_missing', 'The PDF was moved or changed. This is the text the model read.', false],
    ['409 source_changed', 'The PDF was moved or changed. This is the text the model read.', false],
    ['500 internal', "Couldn't load this file.", false],
    ['404 source_missing', "Couldn't load this file.", true]
  ])('on %s says %j, with the stored text for an attachment', async (answer, line, opened) => {
    const shown = renderWithStore(
      <SidePanel
        chat={chat}
        toggle={createRef()}
        besideRing={false}
        sidebarWidth={224}
        sidebarResizing={false}
      />
    )
    const [status, error] = answer.split(' ')
    shown.coreHttp.respond('GET', content, () => ({ status: +status, body: { error, message: 'no' } }))
    shown.coreHttp.respond('GET', `/api/attachments/${key}/content`, () => ({ body: 'The text it read' }))
    await pass()
    ask(shown, null, opened)
    await pass(500)

    expect(screen.getByText(line)).toBeInTheDocument()
    expect(screen.queryAllByText('The text it read')).toHaveLength(opened ? 0 : 1)
    expect(pdf.current.calls).toEqual([])
  })

  it.each([
    ['PasswordException', 'This PDF is password-protected.'],
    ['InvalidPDFException', "Couldn't load this file."]
  ] as const)('on %s says %j over the stored text', async (error, line) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    pdf.current.next({ error })
    await show()
    await pass(500)

    expect(screen.getByText(line)).toBeInTheDocument()
    expect(screen.getByText('The text it read')).toBeInTheDocument()
  })

  it.each(['loading', 'drawing'])('closes the document once when it goes while %s', async (what) => {
    pdf.current.stuck = what === 'loading'
    pdf.current.byHand = true
    const { unmount } = await show()
    await pass(500)
    expect(drawings()).toEqual(what === 'loading' ? [] : ['1 drawing'])

    unmount()
    await pass(2_000)

    expect(drawings()).toEqual(what === 'loading' ? [] : ['1 cancelled'])
    expect([pdf.current.destroyed, pdf.current.workersEnded]).toEqual([1, 1])
  })

  it('closes the document with the panel, and opens it again where it was', async () => {
    const { store } = await show()
    await pass(500)
    await scrollBy(12 + 9 * 910)

    act(() => void store.dispatch(panelClosed({ chat })))
    await pass(500)
    expect(pdf.current.workersEnded).toBe(1)

    act(() => void store.dispatch(panelToggled({ chat })))
    // Chromium tells only now that the view, without its pages, went to the top.
    act(() => {
      view().scrollTop = 0
      view().dispatchEvent(new Event('scroll'))
    })
    await pass(1_000)
    expect(pdf.current.calls).toHaveLength(2)
    expect(view().scrollTop).toBe(12 + 9 * 910)
    expect(drawn()).toEqual([8, 9, 10, 11, 12])
  })
})

describe('a passage of a PDF', () => {
  const stored = pagesOf(40)
    .map(([{ str }], i) => `--- Page ${i + 1} ---\n${str}`)
    .join('\n\n')
  const passage = 'Text of page 30.'
  const place = { at: stored.indexOf(passage), len: passage.length }
  /** Page 30's top, half of its height down, a third of the view above that. */
  const there = 12 + 29 * 910 + 450 - 1000 / 3

  beforeEach(() => {
    // jsdom has no layout: every page is at 0/0, and every stretch of text in the middle of its page.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 900))
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => [new DOMRect(60, 450, 120, 18)]
    })
  })

  afterEach(() => {
    Reflect.deleteProperty(Range.prototype, 'getClientRects')
  })

  it('is a third down the view, without a mark, and again each time it is asked for', async () => {
    const shown = await show({ body: stored }, place)
    await pass(500)

    expect(view().scrollTop).toBeCloseTo(there)
    expect(view().querySelector('mark')).toBeNull()

    await scrollBy(0)
    await pass(500)
    ask(shown, place)
    await pass(500)
    expect(view().scrollTop).toBeCloseTo(there)
  })

  it.each([
    ['the page that was named', 31, there + 910],
    ['its first page when the named one has no part of it', 35, there],
    ['its first page when none was named', undefined, there]
  ])('over two pages opens at %s', async (_name, named, top) => {
    const len = stored.indexOf('Text of page 31.') + 'Text of page 31.'.length - place.at
    await show({ body: stored }, { at: place.at, len, page: named })
    await pass(500)

    expect(view().scrollTop).toBeCloseTo(top)
  })

  it('leaves a reader alone who scrolls before its page is drawn', async () => {
    pdf.current.byHand = true
    await show({ body: stored }, place)
    await pass(500)
    expect(view().scrollTop).toBe(12 + 29 * 910)

    await scrollBy(12 + 29 * 910 + 100)
    pdf.current.byHand = false
    pdf.current.drawings.at(-1)?.finish()
    await pass(500)

    expect(page(30).querySelector('canvas')).not.toBeNull()
    expect(view().scrollTop).toBe(12 + 29 * 910 + 100)
  })

  it('goes to the top of a page that no longer has it', async () => {
    pdf.current.next([...pagesOf(29), [{ str: 'Something else.', hasEOL: false }], ...pagesOf(10)])
    await show({ body: stored }, place)
    await pass(500)

    expect(view().scrollTop).toBe(12 + 29 * 910)
  })

  it('without the stored text opens at the start', async () => {
    await show({ status: 500, body: { error: 'internal', message: 'no' } }, place)
    await pass(500)

    expect(drawn()).toEqual([1, 2, 3])
    expect(view().scrollTop).toBe(0)
  })
})
