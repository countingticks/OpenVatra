import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

const chat = (links?: AnswerLink[]): Wire => {
  const items: TranscriptItem[] = [
    { kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'When?', attachments: [report, notes] },
    { kind: 'answer', seq: 2, runId: 'r1', time: 0, parts: [{ kind: 'text', text }], links }
  ]
  return {
    seq: 10,
    items,
    runs: [{ id: 'r1', chatId: 'c1', state: 'done', profile: 'chat', model: 'tiny', seq: 1, error: null }],
    activeRun: null,
    context: { used: 0, size: 0, parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 } }
  }
}

const drawn = (wire: Wire): React.JSX.Element => (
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
  />
)

function show(wire: Wire): ReturnType<typeof renderWithStore> & { update(wire: Wire): void } {
  const shown = renderWithStore(drawn(wire))
  return {
    ...shown,
    update: (next) =>
      shown.rerender(
        <PlatformProvider platform={shown.platform.platform}>
          <Provider store={shown.store}>{drawn(next)}</Provider>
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

  it('open the file on Enter', async () => {
    show(chat(both))
    tabTo(sentences()[0])

    fireEvent.keyDown(sentences()[0], { key: 'Enter' })

    expect(await screen.findByRole('dialog', { name: 'report.pdf' })).toBeInTheDocument()
  })

  describe('open the file at the passage', () => {
    const passage = 'The tower opened in 1889.'
    const body = `Start \u{1F600}\n${passage}\nThe end.`
    const at = body.indexOf(passage)

    /** A chat whose one link leads to `place` of the file, once core can be asked for its text. */
    const showFile = async (place: Partial<AnswerLink>): Promise<void> => {
      const shown = show(chat([link(tower, place)]))
      shown.coreHttp.respond('GET', '/api/attachments/a1/content', () => ({ status: 200, body }))
      await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
    }
    const openByEnter = async (): Promise<HTMLElement> => {
      tabTo(sentences()[0])
      fireEvent.keyDown(sentences()[0], { key: 'Enter' })
      const dialog = await screen.findByRole('dialog', { name: 'report.pdf' })
      await waitFor(() => expect(dialog.querySelector('pre')?.textContent).toBe(body))
      return dialog
    }

    it('marks exactly the passage and scrolls its start to a third of the box', async () => {
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockReturnValue(900)
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(300)
      await showFile({ at, len: passage.length })

      const dialog = await openByEnter()

      expect(Array.from(dialog.querySelectorAll('mark'), (el) => el.textContent)).toEqual([passage])
      expect(dialog.querySelector('pre')?.scrollTop).toBe(800)
    })

    it('gives the focus back to the sentence, without its pop-up', async () => {
      await showFile({ at, len: passage.length })
      const dialog = await openByEnter()
      await waitFor(() => expect(sentences()).toEqual([]))

      fireEvent.keyDown(dialog, { key: 'Escape' })

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await waitFor(() => expect(sentences()[0]).toHaveFocus())
      expect(popUp(/The tower/)).toBeNull()
    })

    it.each([
      ['a place past the end', { at: 5000, len: 10 }],
      ['a place that ends past the end', { at, len: 5000 }]
    ])('marks nothing for %s', async (_name, place) => {
      await showFile(place)

      expect((await openByEnter()).querySelector('mark')).toBeNull()
    })

    it("marks nothing in the preview of the file's chip", async () => {
      await showFile({ at, len: passage.length })

      fireEvent.click(screen.getByRole('button', { name: 'Preview report.pdf' }))

      const dialog = await screen.findByRole('dialog', { name: 'report.pdf' })
      await waitFor(() => expect(dialog.querySelector('pre')?.textContent).toBe(body))
      expect(dialog.querySelector('mark')).toBeNull()
    })
  })

  it('open the file on a click on the pop-up', async () => {
    show(chat(both))
    tabTo(sentences()[1])

    fireEvent.click(popUp(/Three floors/)!)

    expect(await screen.findByRole('dialog', { name: 'notes.txt' })).toBeInTheDocument()
  })

  it('open nothing on a click', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    show(chat(both))

    fireEvent.mouseDown(sentences()[0])
    fireEvent.mouseUp(sentences()[0])
    fireEvent.click(sentences()[0])
    act(() => vi.advanceTimersByTime(1000))

    expect(popUp(/The tower/)).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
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
})
