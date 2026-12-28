import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { AnswerLink, Attachment, Transcript as Wire, TranscriptItem } from '@app/core/generated'
import { quotableText } from '@app/features/chat/quoteSelection'
import { runView, Transcript } from '@app/features/runs'
import { textRanges } from '@app/features/runs/findText'
import * as keepLine from '@app/features/runs/keepLine'
import { PlatformProvider } from '@app/platform/PlatformProvider'
import { renderWithStore } from '../../../renderWithStore'
import { hoverTrigger } from '../../../showHint'

const report: Attachment = {
  id: 'a1',
  kind: 'text',
  mime: 'application/pdf',
  name: 'report.pdf',
  size: 2048,
  tokens: 500
}
const notes: Attachment = { ...report, id: 'a2', mime: 'text/plain', name: 'notes.txt' }

const text = 'Hello. The tower opened in 1889. It has **three** floors. Bye.'
const tower = 'The tower opened in 1889.'
const floors = 'It has **three** floors.'

/** A link from `stretch` of the answer. */
const link = (stretch: string, overrides: Partial<AnswerLink> = {}): AnswerLink => ({
  from: text.indexOf(stretch),
  to: text.indexOf(stretch) + stretch.length,
  attachmentId: 'a1',
  page: 12,
  at: 0,
  len: 5,
  text: 'The  tower\nopened to the public in 1889.',
  ...overrides
})
const both = [link(tower), link(floors, { attachmentId: 'a2', page: undefined, text: 'Three floors.' })]

const towerPage = {
  n: 1,
  title: 'Tower history',
  url: 'https://www.tower.example/history',
  snippet: '',
  fetched: true
}
/** A link from `stretch` to a page of the search. */
const webLink = (stretch: string, source = 1): AnswerLink =>
  link(stretch, { attachmentId: undefined, page: undefined, at: undefined, len: undefined, source })
const opensAt = 'https://www.tower.example/history#:~:text=opened%20to%20the%20public%20in%201889'

const chat = (links?: AnswerLink[], pages?: (typeof towerPage)[]): Wire => {
  const items: TranscriptItem[] = [
    { kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'When?', attachments: [report, notes] },
    {
      kind: 'answer',
      seq: 2,
      runId: 'r1',
      time: 0,
      parts: [{ kind: 'text', text }],
      links,
      search: pages && { queries: ['q'], sources: pages, linked: true }
    }
  ]
  return {
    seq: 10,
    items,
    runs: [{ id: 'r1', chatId: 'c1', state: 'done', profile: 'chat', model: 'tiny', seq: 1, error: null }],
    activeRun: null,
    context: {
      rev: 0,
      used: 0,
      size: 0,
      parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 },
      estimated: []
    }
  }
}

type OpenFile = React.ComponentProps<typeof Transcript>['onOpenFile']

type OpenPage = NonNullable<React.ComponentProps<typeof Transcript>['onOpenPage']>

type Scroller = React.ComponentProps<typeof Transcript>['scroller']

const drawn = (
  wire: Wire,
  onOpenFile: OpenFile,
  onOpenPage?: OpenPage,
  scroller?: Scroller
): React.JSX.Element => (
  <Transcript
    scroller={scroller}
    view={runView(wire)}
    model="tiny"
    modelLoading={false}
    onContinue={vi.fn()}
    onOpenModelSettings={vi.fn()}
    onRegenerate={vi.fn()}
    onEdit={vi.fn()}
    onRewind={vi.fn()}
    onBranch={vi.fn()}
    onOpenFile={onOpenFile}
    onOpenPage={onOpenPage}
  />
)

function show(
  wire: Wire,
  onOpenPage?: OpenPage,
  scroller?: Scroller
): ReturnType<typeof renderWithStore> & { update(wire: Wire): void; onOpenFile: Mock<OpenFile> } {
  const onOpenFile = vi.fn<OpenFile>()
  const shown = renderWithStore(drawn(wire, onOpenFile, onOpenPage, scroller))
  return {
    ...shown,
    onOpenFile,
    update: (next) =>
      shown.rerender(
        <PlatformProvider platform={shown.platform.platform}>
          <Provider store={shown.store}>{drawn(next, onOpenFile, onOpenPage, scroller)}</Provider>
        </PlatformProvider>
      )
  }
}

const pills = (): HTMLElement[] =>
  screen
    .queryAllByRole('button')
    .filter((el) => el.getAttribute('aria-description')?.startsWith('Closest passage'))
/** The pieces of the sentence a pill stands after. */
const piecesOf = (pill: HTMLElement): HTMLElement[] => {
  const { pills: index } = pill.closest<HTMLElement>('[data-pills]')!.dataset
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-linked="${index}"]`))
}
const grey = (pill: HTMLElement): boolean => piecesOf(pill).every((piece) => piece.dataset.on === 'true')
const answerOf = (container: HTMLElement): HTMLElement =>
  container.querySelector<HTMLElement>('[data-entry="seq:2"] [data-find]')!
const popUp = (name: string | RegExp): HTMLElement | null => screen.queryByRole('button', { name })
/** Moves the focus as Tab does: only a focus that follows a key is one to show. */
const tabTo = (el: HTMLElement): void => {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Tab' })
  act(() => el.focus())
}
const towerPassage = 'The tower opened to the public in 1889.'

describe('linked sentences', () => {
  let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>

  beforeEach(() => {
    writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('are a pill with the short name, described by the file, with the page when it has one', () => {
    const { container } = show(chat(both))

    expect(pills()).toEqual([
      screen.getByRole('button', { name: 'report' }),
      screen.getByRole('button', { name: 'notes' })
    ])
    expect(pills()[0]).toHaveAttribute('aria-description', 'Closest passage: page 12 of report.pdf')
    expect(pills()[1]).toHaveAttribute('aria-description', 'Closest passage: notes.txt')
    const answer = answerOf(container)
    expect(within(answer).queryByRole('group')).toBeNull()
    expect(Array.from(answer.querySelectorAll('button, a[href], [tabindex]'))).toEqual(pills())
  })

  it('name a web page by its site', () => {
    show(chat([webLink(tower)], [towerPage]))

    expect(pills()).toEqual([screen.getByRole('button', { name: 'tower' })])
    expect(pills()[0]).toHaveAttribute('aria-description', 'Closest passage: Tower history, tower.example')
  })

  it.each([
    ['an answer without links', undefined],
    ['an answer matched without a hit', []],
    ['a link to an unknown file', [link(tower, { attachmentId: 'gone' })]]
  ])('%s has none', (_name, links) => {
    const { container } = show(chat(links))

    expect(pills()).toEqual([])
    expect(container.querySelector('[data-linked]')).toBeNull()
    expect(screen.getByText(/The tower opened in 1889\./)).toBeInTheDocument()
  })

  it.each<[string, (pill: HTMLElement) => void, (pill: HTMLElement) => void]>([
    ['pointed at', (pill) => hoverTrigger(pill), (pill) => fireEvent.mouseLeave(pill)],
    ['focused by keyboard', (pill) => tabTo(pill), (pill) => act(() => pill.blur())]
  ])('are grey only while their pill is %s', async (_name, on, off) => {
    show(chat(both))
    const [pill, other] = pills()
    expect(piecesOf(pill).some((piece) => piece.dataset.on)).toBe(false)

    on(pill)
    expect(grey(pill)).toBe(true)
    expect(piecesOf(other).some((piece) => piece.dataset.on)).toBe(false)

    off(pill)
    await waitFor(() => expect(piecesOf(pill).some((piece) => piece.dataset.on)).toBe(false))
  })

  it('stay grey while the pop-up is open, in all their pieces', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    show(chat([link('tower opened in 1889. It has **three** floors.')]))
    const [pill] = pills()

    hoverTrigger(pill)
    act(() => vi.advanceTimersByTime(300))
    fireEvent.mouseLeave(pill)
    fireEvent.mouseEnter(popUp(/The tower/)!)
    act(() => vi.advanceTimersByTime(1000))

    expect(piecesOf(pill).length).toBeGreaterThan(0)
    expect(grey(pill)).toBe(true)
  })

  it('show the passage and its file on keyboard focus, until Esc, and the focus stays', async () => {
    show(chat(both))
    const [pill] = pills()

    tabTo(pill)
    expect(popUp(new RegExp(towerPassage))).toHaveTextContent(`${towerPassage}report.pdf · p. 12`)
    const file = within(popUp(new RegExp(towerPassage))!).getByTitle('report.pdf')
    expect(file).toHaveTextContent('report.pdf')

    fireEvent.keyDown(pill, { key: 'Escape' })
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
    expect(pill).toHaveFocus()
    expect(grey(pill)).toBe(true)
  })

  it('close the pop-up when the pill loses the focus', async () => {
    show(chat(both))
    tabTo(pills()[0])
    expect(popUp(/The tower/)).toBeInTheDocument()

    act(() => pills()[0].blur())

    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it('close the pop-up when the chat scrolls', async () => {
    const { container } = show(chat(both))
    tabTo(pills()[0])
    // The pop-up listens from the next frame on.
    await act(() => new Promise((done) => requestAnimationFrame(done)))

    fireEvent.scroll(container)

    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it.each([
    ['at its passage', { at: 9, len: 25 }],
    ['past the end of the file', { at: 5000, len: 10 }],
    ['that ends past the end of the file', { at: 9, len: 5000 }]
  ])('open the file on a click of the pill: a place %s', async (_name, place) => {
    const { onOpenFile } = show(chat([link(tower, place)]))
    const [pill] = pills()
    tabTo(pill)

    fireEvent.click(pill)

    expect(onOpenFile.mock.calls).toEqual([[report, { ...place, page: 12 }, pill]])
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it.each([
    ['the file', chat(both)],
    ['the page', chat([webLink(tower)], [towerPage])]
  ])('show no pop-up when the focus comes back to the pill from %s', async (_name, wire) => {
    show(wire, vi.fn<OpenPage>())
    const [pill] = pills()
    tabTo(pill)
    fireEvent.click(pill)
    act(() => pill.blur())
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())

    tabTo(pill)

    expect(pill).toHaveFocus()
    expect(popUp(/The tower/)).toBeNull()

    act(() => pill.blur())
    tabTo(pill)
    expect(popUp(/The tower/)).toBeInTheDocument()
  })

  it("the file's chip opens it without a place", () => {
    const { onOpenFile } = show(chat(both))
    const chip = screen.getByRole('button', { name: 'Preview report.pdf' })

    fireEvent.click(chip)

    expect(onOpenFile.mock.calls).toEqual([[report, null, chip]])
  })

  it('open the file on a click on the pop-up', () => {
    const { onOpenFile } = show(chat(both))
    tabTo(pills()[1])

    fireEvent.click(popUp(/Three floors/)!)

    expect(onOpenFile.mock.calls).toEqual([[notes, { at: 0, len: 5 }, pills()[1]]])
  })

  it('do nothing when the sentence is pointed at or clicked', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { onOpenFile } = show(chat(both))
    const [sentence] = piecesOf(pills()[0])

    hoverTrigger(sentence)
    fireEvent.mouseDown(sentence)
    fireEvent.mouseUp(sentence)
    fireEvent.click(sentence)
    act(() => vi.advanceTimersByTime(1000))

    expect(sentence).not.toHaveAttribute('data-on')
    expect(popUp(/The tower/)).toBeNull()
    expect(onOpenFile).not.toHaveBeenCalled()
  })

  it('show the passage 300 ms after the pointer came to the pill, and while it is on the pop-up', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    show(chat(both))
    const pass = (ms: number): void => {
      act(() => vi.advanceTimersByTime(ms))
    }

    hoverTrigger(pills()[0])
    pass(299)
    expect(popUp(/The tower/)).toBeNull()
    pass(1)
    const shown = popUp(/The tower/)!
    expect(shown).toBeInTheDocument()

    fireEvent.mouseLeave(pills()[0])
    fireEvent.mouseEnter(shown)
    pass(1000)
    expect(popUp(/The tower/)).toBeInTheDocument()

    fireEvent.mouseLeave(shown)
    pass(1000)
    expect(popUp(/The tower/)).toBeNull()
  })

  it("show the next pill's passage at once while one is open", () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    show(chat(both))
    hoverTrigger(pills()[0])
    act(() => vi.advanceTimersByTime(300))

    fireEvent.mouseLeave(pills()[0])
    hoverTrigger(pills()[1])

    expect(popUp(/^Three floors\./)).toBeInTheDocument()
  })

  it('show nothing when the pill comes to lie under a pointer that rests', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    show(chat(both))

    fireEvent.mouseEnter(pills()[0])
    act(() => vi.advanceTimersByTime(1000))

    expect(popUp(/The tower/)).toBeNull()
    expect(piecesOf(pills()[0])[0]).not.toHaveAttribute('data-on')
  })

  it('show nothing while a mouse button is down', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    show(chat(both))

    fireEvent.mouseMove(pills()[0], { buttons: 1 })
    act(() => vi.advanceTimersByTime(1000))

    expect(popUp(/The tower/)).toBeNull()
    expect(piecesOf(pills()[0])[0]).not.toHaveAttribute('data-on')
  })

  it.each([
    ['the file', chat(both)],
    ['the page', chat([webLink(tower)], [towerPage])]
  ])('open %s on a click, and a resting pointer brings no pop-up back', async (_name, wire) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const onOpenPage = vi.fn<OpenPage>()
    const { onOpenFile } = show(wire, onOpenPage)
    const [pill] = pills()
    hoverTrigger(pill)
    act(() => vi.advanceTimersByTime(300))
    expect(popUp(/The tower/)).toBeInTheDocument()

    fireEvent.click(pill)
    const [opened] = [...onOpenFile.mock.calls, ...onOpenPage.mock.calls]
    expect(opened.at(-1)).toBe(pill)
    fireEvent.mouseMove(pill)
    act(() => vi.advanceTimersByTime(1000))

    await vi.waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it("show the second one's passage when the focus moves to it", async () => {
    show(chat(both))
    tabTo(pills()[0])

    tabTo(pills()[1])

    expect(popUp(/^Three floors\./)).toHaveTextContent('Three floors.notes.txt')
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it('show the passage as it is written', () => {
    show(chat([link(tower, { text: 'a <b>bold</b> **x** word' })]))

    tabTo(pills()[0])

    expect(popUp(/a <b>bold<\/b> \*\*x\*\* word/)).toBeInTheDocument()
  })

  it('fade in only when they come while the chat is open, and only once', () => {
    const fading = (): boolean[] =>
      pills().map((el) => el.closest<HTMLElement>('[data-pills]')!.dataset.fade === 'true')
    const early = show(chat(both))
    expect(fading()).toEqual([false, false])
    early.unmount()

    const { update } = show(chat())
    update(chat(both))
    expect(fading()).toEqual([true, true])

    update({ ...chat(both), items: [] })
    expect(pills()).toEqual([])
    update(chat(both))
    expect(fading()).toEqual([false, false])
  })

  it('keep the line being read once when they come to a drawn answer, and not when there at opening', () => {
    const kept = vi.spyOn(keepLine, 'keepLine').mockImplementation(() => {})
    const scroller = { current: document.createElement('div') }
    const early = show(chat(both), undefined, scroller)
    expect(kept).not.toHaveBeenCalled()
    early.unmount()

    const { update } = show(chat(), undefined, scroller)
    update(chat(both))
    update(chat(both))

    expect(kept).toHaveBeenCalledTimes(1)
    expect(kept.mock.calls[0][0]).toBe(scroller.current)
  })

  it('leave finding text and copying the answer as they are', () => {
    const { container } = show(chat(both))
    const answer = answerOf(container)

    const found = textRanges(answer, '1889. It has three')
    expect(found.map(String)).toEqual(['1889. It has three'])
    expect(answer.textContent).toBe(text.replaceAll('**', ''))

    fireEvent.click(screen.getByRole('button', { name: 'Copy answer' }))
    expect(writeText).toHaveBeenCalledWith(text)
  })

  it('leave the pills out of a quote', () => {
    const { container } = show(chat(both))
    const answer = answerOf(container)
    const range = document.createRange()
    range.setStart(piecesOf(pills()[0])[0].firstChild!, 0)
    const last = piecesOf(pills()[1]).at(-1)!
    range.setEnd(last, last.childNodes.length)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)

    expect(quotableText(window.getSelection(), answer.parentElement!)).toBe(
      'The tower opened in 1889. It has three floors.'
    )
  })

  it.each([
    ['cut', 200, 'report'],
    ['whole', 100, null]
  ])('have a title only while the name is cut: %s', (_name, width, title) => {
    show(chat(both))
    const [pill] = pills()
    Object.defineProperty(pill.firstElementChild, 'scrollWidth', { value: width })
    Object.defineProperty(pill.firstElementChild, 'clientWidth', { value: 130 })

    hoverTrigger(pill)

    expect(pill.getAttribute('title')).toBe(title)
  })

  it.each([
    ['a title', 'Tower history', 'Tower history, tower.example', 'Tower history · tower.example'],
    ['a blank title', '  ', 'tower.example', 'tower.example']
  ])('to a web page are described by it and show its passage: %s', (_name, title, described, line) => {
    show(chat([webLink(tower)], [{ ...towerPage, title }]))
    const [pill] = pills()

    expect(pill).toHaveAttribute('aria-description', `Closest passage: ${described}`)
    tabTo(pill)
    expect(popUp(new RegExp(towerPassage))?.textContent).toBe(`${towerPassage}${line}`)
  })

  it.each([
    ['a title', 'Tower history', 'page 12 of Tower history, tower.example'],
    ['a blank title', '  ', 'page 12 of tower.example']
  ])('to a page of a PDF on the web are described with the page: %s', (_name, title, described) => {
    show(chat([{ ...webLink(tower), page: 12 }], [{ ...towerPage, title }]))

    expect(pills()[0]).toHaveAttribute('aria-description', `Closest passage: ${described}`)
  })

  it('to a page of a PDF on the web show the page and open it there', () => {
    const onOpenPage = vi.fn<OpenPage>()
    show(chat([{ ...webLink(tower), page: 12 }], [towerPage]), onOpenPage)
    const [pill] = pills()
    tabTo(pill)
    expect(popUp(new RegExp(towerPassage))?.textContent).toBe(
      `${towerPassage}Tower history · tower.example · p. 12`
    )

    fireEvent.click(pill)

    expect(onOpenPage.mock.calls).toEqual([['https://www.tower.example/history#page=12', pill]])
  })

  it.each([
    ['a click of the pill', (pill: HTMLElement) => fireEvent.click(pill)],
    ['a click on the pop-up', () => fireEvent.click(popUp(/The tower/)!)]
  ])('open the page at the passage once on %s', async (_name, press) => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const onOpenPage = vi.fn<OpenPage>()
    const { onOpenFile } = show(chat([webLink(tower)], [towerPage]), onOpenPage)
    const [pill] = pills()
    tabTo(pill)

    press(pill)

    expect(onOpenPage.mock.calls).toEqual([[opensAt, pill]])
    expect(open).not.toHaveBeenCalled()
    expect(onOpenFile).not.toHaveBeenCalled()
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it('open the page in the default browser when nothing else shows pages', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    show(chat([webLink(tower)], [towerPage]))
    const [pill] = pills()
    tabTo(pill)

    fireEvent.click(pill)

    expect(open.mock.calls).toEqual([[opensAt, '_blank', 'noreferrer']])
  })

  it.each([
    ['a file that is gone', link(tower, { attachmentId: 'gone' }), towerPage],
    ['a page the search did not find', webLink(tower, 9), towerPage],
    ['a javascript: address', webLink(tower), { ...towerPage, url: 'javascript:alert(1)' }]
  ])('to %s have no pill', (_name, badLink, page) => {
    const { container } = show(chat([badLink], [page]))

    expect(pills()).toEqual([])
    expect(container.querySelector('[data-linked]')).toBeNull()
  })

  it('to a file and to a page in one answer each open their own', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const onOpenPage = vi.fn<OpenPage>()
    const { onOpenFile } = show(chat([link(tower), webLink(floors)], [towerPage]), onOpenPage)
    const [file, page] = pills()

    tabTo(file)
    fireEvent.click(file)
    expect(onOpenFile.mock.calls).toEqual([[report, { at: 0, len: 5, page: 12 }, file]])
    expect(onOpenPage).not.toHaveBeenCalled()

    tabTo(page)
    fireEvent.click(page)
    expect(onOpenPage.mock.calls).toEqual([[opensAt, page]])
    expect(open).not.toHaveBeenCalled()
    expect(onOpenFile).toHaveBeenCalledTimes(1)
  })
})
