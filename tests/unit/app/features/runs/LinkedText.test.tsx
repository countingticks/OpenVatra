import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { AnswerLink, Attachment, Transcript as Wire, TranscriptItem } from '@app/core/generated'
import { runView, Transcript } from '@app/features/runs'
import { textRanges } from '@app/features/runs/findText'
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

const drawn = (wire: Wire, onOpenFile: OpenFile, onOpenPage?: OpenPage): React.JSX.Element => (
  <Transcript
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
  onOpenPage?: OpenPage
): ReturnType<typeof renderWithStore> & { update(wire: Wire): void; onOpenFile: Mock<OpenFile> } {
  const onOpenFile = vi.fn<OpenFile>()
  const shown = renderWithStore(drawn(wire, onOpenFile, onOpenPage))
  return {
    ...shown,
    onOpenFile,
    update: (next) =>
      shown.rerender(
        <PlatformProvider platform={shown.platform.platform}>
          <Provider store={shown.store}>{drawn(next, onOpenFile, onOpenPage)}</Provider>
        </PlatformProvider>
      )
  }
}

const sentences = (): HTMLElement[] =>
  screen
    .queryAllByRole('group')
    .filter((el) => el.getAttribute('aria-description')?.startsWith('Closest passage'))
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

  it('are described by their file, with the page when it has one', () => {
    show(chat(both))

    expect(sentences().map((el) => el.textContent)).toEqual([tower, 'It has three floors.'])
    expect(sentences()[0]).toHaveAttribute('aria-description', 'Closest passage: page 12 of report.pdf')
    expect(sentences()[1]).toHaveAttribute('aria-description', 'Closest passage: notes.txt')
    expect(sentences().map((el) => el.tabIndex)).toEqual([0, 0])
  })

  it.each([
    ['an answer without links', undefined],
    ['an answer matched without a hit', []],
    ['a link to an unknown file', [link(tower, { attachmentId: 'gone' })]]
  ])('%s has none', (_name, links) => {
    const { container } = show(chat(links))

    expect(sentences()).toEqual([])
    expect(container.querySelector('[data-find] [tabindex]')).toBeNull()
    expect(screen.getByText(/The tower opened in 1889\./)).toBeInTheDocument()
  })

  it('show the passage and its file on keyboard focus, until Esc, and the focus stays', async () => {
    show(chat(both))
    const [sentence] = sentences()

    tabTo(sentence)
    expect(popUp(new RegExp(towerPassage))).toHaveTextContent(`${towerPassage}report.pdf · p. 12`)
    const file = within(popUp(new RegExp(towerPassage))!).getByTitle('report.pdf')
    expect(file).toHaveTextContent('report.pdf')

    fireEvent.keyDown(sentence, { key: 'Escape' })
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
    expect(sentence).toHaveFocus()
  })

  it('close the pop-up when they lose the focus', async () => {
    show(chat(both))
    tabTo(sentences()[0])
    expect(popUp(/The tower/)).toBeInTheDocument()

    act(() => sentences()[0].blur())

    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it('close the pop-up when the chat scrolls', async () => {
    const { container } = show(chat(both))
    tabTo(sentences()[0])
    // The pop-up listens from the next frame on.
    await act(() => new Promise((done) => requestAnimationFrame(done)))

    fireEvent.scroll(container)

    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it.each([
    ['at its passage', { at: 9, len: 25 }],
    ['past the end of the file', { at: 5000, len: 10 }],
    ['that ends past the end of the file', { at: 9, len: 5000 }]
  ])('open the file on Enter: a place %s', async (_name, place) => {
    const { onOpenFile } = show(chat([link(tower, place)]))
    const [sentence] = sentences()
    tabTo(sentence)

    fireEvent.keyDown(sentence, { key: 'Enter' })

    expect(onOpenFile.mock.calls).toEqual([[report, { ...place, page: 12 }, sentence]])
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it.each([
    ['the file', chat(both)],
    ['the page', chat([webLink(tower)], [towerPage])]
  ])('show no pop-up when the focus comes back to them from %s', async (_name, wire) => {
    show(wire, vi.fn<OpenPage>())
    const [sentence] = sentences()
    tabTo(sentence)
    fireEvent.keyDown(sentence, { key: 'Enter' })
    act(() => sentence.blur())
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())

    tabTo(sentence)

    expect(sentence).toHaveFocus()
    expect(popUp(/The tower/)).toBeNull()

    act(() => sentence.blur())
    tabTo(sentence)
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
    tabTo(sentences()[1])

    fireEvent.click(popUp(/Three floors/)!)

    expect(onOpenFile.mock.calls).toEqual([[notes, { at: 0, len: 5 }, sentences()[1]]])
  })

  it('open nothing on a click', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { onOpenFile } = show(chat(both))

    fireEvent.mouseDown(sentences()[0])
    fireEvent.mouseUp(sentences()[0])
    fireEvent.click(sentences()[0])
    act(() => vi.advanceTimersByTime(1000))

    expect(popUp(/The tower/)).toBeNull()
    expect(onOpenFile).not.toHaveBeenCalled()
  })

  it('show the passage 300 ms after the pointer came to rest, and while it is on the pop-up', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    show(chat(both))
    const pass = (ms: number): void => {
      act(() => vi.advanceTimersByTime(ms))
    }

    hoverTrigger(sentences()[0])
    pass(299)
    expect(popUp(/The tower/)).toBeNull()
    pass(1)
    const shown = popUp(/The tower/)!
    expect(shown).toBeInTheDocument()

    fireEvent.mouseLeave(sentences()[0])
    fireEvent.mouseEnter(shown)
    pass(1000)
    expect(popUp(/The tower/)).toBeInTheDocument()

    fireEvent.mouseLeave(shown)
    pass(1000)
    expect(popUp(/The tower/)).toBeNull()
  })

  it("show the second one's passage when the focus moves to it", async () => {
    show(chat(both))
    tabTo(sentences()[0])

    tabTo(sentences()[1])

    expect(popUp(/^Three floors\./)).toHaveTextContent('Three floors.notes.txt')
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it('show the passage as it is written', () => {
    show(chat([link(tower, { text: 'a <b>bold</b> **x** word' })]))

    tabTo(sentences()[0])

    expect(popUp(/a <b>bold<\/b> \*\*x\*\* word/)).toBeInTheDocument()
  })

  it('fade in only when they come while the chat is open, and only once', () => {
    const fading = (): boolean[] => sentences().map((el) => el.dataset.fade === 'true')
    const early = show(chat(both))
    expect(fading()).toEqual([false, false])
    early.unmount()

    const { update } = show(chat())
    update(chat(both))
    expect(fading()).toEqual([true, true])

    update({ ...chat(both), items: [] })
    expect(sentences()).toEqual([])
    update(chat(both))
    expect(fading()).toEqual([false, false])
  })

  it('leave finding text and copying the answer as they are', () => {
    const { container } = show(chat(both))
    const answer = container.querySelector('[data-entry="seq:2"] [data-find]')!

    const found = textRanges(answer, '1889. It has three')
    expect(found.map(String)).toEqual(['1889. It has three'])

    fireEvent.click(screen.getByRole('button', { name: 'Copy answer' }))
    expect(writeText).toHaveBeenCalledWith(text)
  })

  it.each([
    ['a title', 'Tower history', 'Tower history, tower.example', 'Tower history · tower.example'],
    ['a blank title', '  ', 'tower.example', 'tower.example']
  ])('to a web page are described by it and show its passage: %s', (_name, title, described, line) => {
    show(chat([webLink(tower)], [{ ...towerPage, title }]))
    const [sentence] = sentences()

    expect(sentence).toHaveAttribute('aria-description', `Closest passage: ${described}`)
    tabTo(sentence)
    expect(popUp(new RegExp(towerPassage))?.textContent).toBe(`${towerPassage}${line}`)
  })

  it.each([
    ['a title', 'Tower history', 'page 12 of Tower history, tower.example'],
    ['a blank title', '  ', 'page 12 of tower.example']
  ])('to a page of a PDF on the web are described with the page: %s', (_name, title, described) => {
    show(chat([{ ...webLink(tower), page: 12 }], [{ ...towerPage, title }]))

    expect(sentences()[0]).toHaveAttribute('aria-description', `Closest passage: ${described}`)
  })

  it('to a page of a PDF on the web show the page and open it there', () => {
    const onOpenPage = vi.fn<OpenPage>()
    show(chat([{ ...webLink(tower), page: 12 }], [towerPage]), onOpenPage)
    const [sentence] = sentences()
    tabTo(sentence)
    expect(popUp(new RegExp(towerPassage))?.textContent).toBe(
      `${towerPassage}Tower history · tower.example · p. 12`
    )

    fireEvent.keyDown(sentence, { key: 'Enter' })

    expect(onOpenPage.mock.calls).toEqual([['https://www.tower.example/history#page=12', sentence]])
  })

  it.each([
    ['Enter', (sentence: HTMLElement) => fireEvent.keyDown(sentence, { key: 'Enter' })],
    ['a click on the pop-up', () => fireEvent.click(popUp(/The tower/)!)]
  ])('open the page at the passage once on %s', async (_name, press) => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const onOpenPage = vi.fn<OpenPage>()
    const { onOpenFile } = show(chat([webLink(tower)], [towerPage]), onOpenPage)
    const [sentence] = sentences()
    tabTo(sentence)

    press(sentence)

    expect(onOpenPage.mock.calls).toEqual([[opensAt, sentence]])
    expect(open).not.toHaveBeenCalled()
    expect(onOpenFile).not.toHaveBeenCalled()
    await waitFor(() => expect(popUp(/The tower/)).toBeNull())
  })

  it('open the page in the default browser when nothing else shows pages', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    show(chat([webLink(tower)], [towerPage]))
    const [sentence] = sentences()
    tabTo(sentence)

    fireEvent.keyDown(sentence, { key: 'Enter' })

    expect(open.mock.calls).toEqual([[opensAt, '_blank', 'noreferrer']])
  })

  it.each([
    ['a page the search did not find', webLink(tower, 9), towerPage],
    ['a javascript: address', webLink(tower), { ...towerPage, url: 'javascript:alert(1)' }]
  ])('to %s are not grey', (_name, badLink, page) => {
    const { container } = show(chat([badLink], [page]))

    expect(sentences()).toEqual([])
    expect(container.querySelector('[data-linked]')).toBeNull()
  })

  it('to a file and to a page in one answer each open their own', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const onOpenPage = vi.fn<OpenPage>()
    const { onOpenFile } = show(chat([link(tower), webLink(floors)], [towerPage]), onOpenPage)
    const [file, page] = sentences()

    tabTo(file)
    fireEvent.keyDown(file, { key: 'Enter' })
    expect(onOpenFile.mock.calls).toEqual([[report, { at: 0, len: 5, page: 12 }, file]])
    expect(onOpenPage).not.toHaveBeenCalled()

    tabTo(page)
    fireEvent.keyDown(page, { key: 'Enter' })
    expect(onOpenPage.mock.calls).toEqual([[opensAt, page]])
    expect(open).not.toHaveBeenCalled()
    expect(onOpenFile).toHaveBeenCalledTimes(1)
  })
})
