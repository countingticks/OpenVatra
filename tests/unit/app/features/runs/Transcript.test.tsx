import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Blob as NodeBlob } from 'node:buffer'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { coreEvent, isDeltaEvent, liveDeltas } from '@app/core/events'
import type {
  Attachment,
  Event,
  PromptItem,
  MessageStats,
  Quote,
  RunSnapshot,
  Transcript as Wire,
  TranscriptItem
} from '@app/core/generated'
import { runView, Transcript } from '@app/features/runs'
import { textRanges } from '@app/features/runs/findText'
import { PlatformProvider } from '@app/platform/PlatformProvider'
import { MessageRegion } from '@app/ui/MessageRegion'
import { applyMotion } from '@app/ui/motion'
import { fullTime } from '@app/ui/relativeTime'
import { endFakeFrames } from '../../../endFakeFrames'
import type { OptionalMember } from '../../../fakePlatform'
import { renderWithStore } from '../../../renderWithStore'
import { hintShown, showHint } from '../../../showHint'

const stats = (overrides: Partial<MessageStats> = {}): MessageStats => ({
  promptTokens: 412,
  answerTokens: 286,
  exact: true,
  tokensPerSecond: 38.2,
  firstTokenMs: 100,
  durationMs: 7500,
  contextSize: 8192,
  reasoningMs: 0,
  ...overrides
})

const run = (overrides: Partial<RunSnapshot> = {}): RunSnapshot => ({
  id: 'r1',
  chatId: 'c1',
  state: 'done',
  profile: 'chat',
  model: 'tiny',
  seq: 1,
  error: null,
  ...overrides
})

function transcript(items: TranscriptItem[], runs: RunSnapshot[] = [run()], active?: RunSnapshot): Wire {
  return {
    seq: 10,
    items,
    runs,
    activeRun: active ?? null,
    context: {
      rev: 0,
      used: 0,
      size: 0,
      parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 },
      estimated: []
    }
  }
}

const input = (seq: number, text: string, runId = 'r1'): TranscriptItem => ({
  kind: 'input',
  seq,
  runId,
  time: 0,
  text
})

const answer = (seq: number, overrides: Partial<TranscriptItem> = {}, runId = 'r1'): TranscriptItem => ({
  kind: 'answer',
  seq,
  runId,
  time: 0,
  parts: [{ kind: 'text', text: 'An answer' }],
  stats: stats(),
  partial: false,
  ...overrides
})

const summary = (seq: number, overrides: Partial<TranscriptItem> = {}): TranscriptItem => ({
  kind: 'summary',
  seq,
  runId: 'r1',
  time: 0,
  text: 'SUMMARY',
  ...overrides
})

const request = (
  seq: number,
  compactState: 'pending' | 'done' | 'failed' | 'skipped',
  runId = 'r1',
  overrides: Partial<TranscriptItem> = {}
): TranscriptItem => ({ kind: 'compact', seq, runId, time: 0, compactState, ...overrides })

const frame = (type: string, data: object, stream = 'run:r1'): Event =>
  ({ type, stream, v: 1, time: 0, data }) as Event

interface Shown extends ReturnType<typeof renderWithStore> {
  onContinue: Mock<(runId: string) => void>
  onOpenModelSettings: Mock<() => void>
  onRegenerate: Mock<() => void>
  onEdit: Mock<(runId: string, text: string, quotes: Quote[], attachments: string[]) => Promise<void>>
  onRewind: Mock<(runId: string) => Promise<void>>
  onBranch: Mock<(seq: number) => void>
  onOpenFile: Mock<React.ComponentProps<typeof Transcript>['onOpenFile']>
  /** Dispatches a core event and lets the next animation frame render it. */
  push(event: Event): void
  /** Shows what core has now. */
  update(wire: Wire): void
}

function show(
  wire: Wire,
  options: {
    modelLoading?: boolean
    onEdit?: Mock<(runId: string, text: string, quotes: Quote[], attachments: string[]) => Promise<void>>
    onRewind?: Mock<(runId: string) => Promise<void>>
    scroller?: React.RefObject<HTMLElement | null>
    header?: React.ReactNode
    reveal?: string | null
    risingAfter?: number | null
    projectFiles?: readonly Attachment[]
    prompts?: readonly PromptItem[]
    onSlash?: Mock<() => void>
    onSearchWeb?: Mock<() => void>
    /** Platform members left out, as on a host without them. */
    omit?: readonly OptionalMember[]
  } = {}
): Shown {
  const onContinue = vi.fn<(runId: string) => void>()
  const onOpenModelSettings = vi.fn<() => void>()
  const onRegenerate = vi.fn<() => void>()
  const onEdit =
    options.onEdit ??
    vi
      .fn<(runId: string, text: string, quotes: Quote[], attachments: string[]) => Promise<void>>()
      .mockResolvedValue(undefined)
  const onBranch = vi.fn<(seq: number) => void>()
  const onOpenFile = vi.fn<React.ComponentProps<typeof Transcript>['onOpenFile']>()
  const onRewind = options.onRewind ?? vi.fn<(runId: string) => Promise<void>>().mockResolvedValue(undefined)
  const element = (shownWire: Wire): React.JSX.Element => (
    <Transcript
      view={runView(shownWire)}
      model="tiny"
      modelLoading={options.modelLoading ?? false}
      onContinue={onContinue}
      onOpenModelSettings={onOpenModelSettings}
      onRegenerate={onRegenerate}
      onSearchWeb={options.onSearchWeb}
      onEdit={onEdit}
      onRewind={onRewind}
      onBranch={onBranch}
      onOpenFile={onOpenFile}
      projectFiles={options.projectFiles}
      prompts={options.prompts}
      onSlash={options.onSlash}
      header={options.header}
      scroller={options.scroller}
      reveal={options.reveal}
      risingAfter={options.risingAfter}
    />
  )
  const rendered = renderWithStore(element(wire), {}, { omit: options.omit })
  const update = (next: Wire): void =>
    rendered.rerender(
      <PlatformProvider platform={rendered.platform.platform}>
        <Provider store={rendered.store}>{element(next)}</Provider>
      </PlatformProvider>
    )
  const push = (event: Event): void => {
    act(() => {
      rendered.store.dispatch(isDeltaEvent(event) ? liveDeltas([event]) : coreEvent(event))
    })
    act(() => vi.advanceTimersToNextFrame())
  }
  return {
    ...rendered,
    onContinue,
    onOpenModelSettings,
    onRegenerate,
    onEdit,
    onRewind,
    onBranch,
    onOpenFile,
    push,
    update
  }
}

describe('Transcript', () => {
  let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
    writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    // These tests are about what is shown, not when: a live answer is there at once.
    applyMotion(true)
  })

  afterEach(() => {
    endFakeFrames()
  })

  it('lets a live answer out over frames with animations on', () => {
    applyMotion(false)
    const running = run({ state: 'running' })
    const { push } = show(transcript([input(1, 'Hi')], [running], running))

    push(frame('message.delta', { text: 'Hello there ', n: 1 }))
    expect(screen.queryByText('Hello there')).toBeNull()
    for (let i = 0; i < 30; i++) act(() => vi.advanceTimersToNextFrame())

    const words = [...document.querySelectorAll('[data-fresh]')]
    expect(words.map((word) => word.textContent)).toEqual(['Hello ', 'there'])
    expect(words[0].closest('p')).toHaveTextContent(/^Hello there$/)
  })

  it('shows the input as a bubble and the answer as markdown', () => {
    show(
      transcript([input(1, 'Make a list'), answer(2, { parts: [{ kind: 'text', text: '- one\n- two' }] })])
    )

    expect(screen.getByText('Make a list')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['one', 'two'])
  })

  it.each([
    ['past risingAfter', 2, [false, true]],
    ['left out', undefined, [false, false]]
  ])('lets only the inputs %s rise in', (_name, risingAfter, expected) => {
    show(transcript([input(1, 'First'), input(3, 'Second')]), { risingAfter })

    const rises = ['First', 'Second'].map((text) =>
      (screen.getByText(text).closest('.flex-col') as HTMLElement).classList.contains('animate-in')
    )
    expect(rises).toEqual(expected)
  })

  it('marks a queued input', () => {
    show(transcript([input(1, 'A'), input(2, 'B')], [run({ state: 'running' })], run({ state: 'running' })))

    expect(screen.getByText('Queued')).toBeInTheDocument()
  })

  it('keeps the thinking collapsed until opened, labelled with its time', () => {
    show(
      transcript([
        input(1, 'Hi'),
        answer(2, {
          parts: [
            { kind: 'reasoning', text: 'Let me think' },
            { kind: 'text', text: 'Hello' }
          ],
          stats: stats({ reasoningMs: 12_000 })
        })
      ])
    )
    const disclosure = screen.getByRole('button', { name: 'Thought for 12 s' })

    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Let me think')).toBeNull()
    fireEvent.click(disclosure)
    expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Let me think')).toBeInTheDocument()
  })

  it('labels live reasoning "Thinking…", then the time it took once text arrives', () => {
    const { push } = show(
      transcript([input(1, 'Hi')], [run({ state: 'running' })], run({ state: 'running' }))
    )

    push(frame('reasoning.delta', { text: 'hmm', n: 1 }))
    expect(screen.getByRole('button', { name: 'Thinking…' })).toBeInTheDocument()

    push(frame('message.delta', { text: 'Hello there', n: 2 }))
    expect(screen.getByRole('button', { name: /^Thought for \d+ s$/ })).toBeInTheDocument()
    expect(screen.getByText('Hello there')).toBeInTheDocument()
  })

  it('renders a live answer with its list in one piece and an open code block as plain text', () => {
    const { push } = show(
      transcript([input(1, 'Hi')], [run({ state: 'running' })], run({ state: 'running' }))
    )

    push(frame('message.delta', { text: '## Steps\n\n1. one\n\n2. two\n\n', n: 1 }))
    push(frame('message.delta', { text: '```ts\nconst a = 1\n', n: 2 }))

    expect(screen.getByRole('heading', { name: 'Steps' })).toBeInTheDocument()
    expect(screen.getAllByRole('list')).toHaveLength(1)
    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByText('const a = 1')).toBeInTheDocument()
  })

  it('says why a live answer has not started: the lease, or the model loading', () => {
    const active = run({ state: 'queued' })
    const { push, unmount } = show(transcript([input(1, 'Hi')], [active], active))
    push(
      frame(
        'sched.state',
        { holder: 'r9', waiting: [{ runId: 'r1', time: 0, why: 'another chat is answering' }] },
        'system'
      )
    )
    expect(screen.getByText('Waiting: another chat is answering')).toBeInTheDocument()
    unmount()

    const running = run({ state: 'running' })
    show(transcript([input(1, 'Hi')], [running], running), { modelLoading: true })
    expect(screen.getByText('Loading tiny…')).toBeInTheDocument()
  })

  it('shows Reading context after a second', () => {
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame']
    })
    const running = run({ state: 'running' })
    const { push } = show(transcript([input(1, 'Hi')], [running], running))

    push(frame('prompt.progress', { chatId: 'c1', processed: 600, total: 1000 }))
    expect(screen.queryByText(/Reading context/)).toBeNull()

    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.getByText('Reading context… 60%')).toBeInTheDocument()

    push(frame('message.delta', { text: 'Hello', n: 1 }))
    expect(screen.queryByText(/Reading context/)).toBeNull()
    expect(screen.getByText('Hello')).toBeInTheDocument()
  })

  it('shows the model loading instead of progress', () => {
    const running = run({ state: 'running' })
    const { push } = show(transcript([input(1, 'Hi')], [running], running), { modelLoading: true })

    push(frame('prompt.progress', { chatId: 'c1', processed: 600, total: 1000 }))

    expect(screen.getByText('Loading tiny…')).toBeInTheDocument()
    expect(screen.queryByText(/Reading context/)).toBeNull()
  })

  describe('search', () => {
    const source = (n: number, title: string, url: string): object => ({
      n,
      title,
      url,
      snippet: '',
      fetched: true
    })
    const searched = (search: object): Wire =>
      transcript([input(1, 'Hi'), answer(2, { search: search as TranscriptItem['search'] })])

    it('a finished answer lists its sources under the text, and not what it searched for', () => {
      show(
        searched({
          queries: ['llama news', 'llama release'],
          sources: [
            source(1, 'Alpha', 'https://www.alpha.example/a'),
            source(2, 'Beta', 'https://beta.example')
          ]
        })
      )

      expect(screen.queryByText(/Searched/)).toBeNull()
      expect(screen.queryByText(/llama news/)).toBeNull()
      expect(screen.getByText('Sources:')).toBeInTheDocument()
      const list = screen.getByRole('list', { name: 'Sources' })
      const items = within(list).getAllByRole('listitem')
      expect(items.map((item) => item.textContent)).toEqual(['Alpha — alpha.example', 'Beta — beta.example'])
      expect(within(list).getByRole('link', { name: 'Alpha' })).toHaveAttribute(
        'href',
        'https://www.alpha.example/a'
      )
      expect(within(list).getByRole('link', { name: 'Beta' })).toHaveAttribute('href', 'https://beta.example')
      const text = screen.getByText('An answer')
      expect(text.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('a source with no title shows its site instead', () => {
      show(searched({ queries: ['q'], sources: [source(1, '', 'https://www.alpha.example/a')] }))

      expect(screen.getByRole('link', { name: 'alpha.example' })).toHaveAttribute(
        'href',
        'https://www.alpha.example/a'
      )
    })

    it('a failed search says so under the answer and shows no list', () => {
      show(searched({ queries: [], sources: [], failed: 'Brave Search refused the key.' }))

      const note = screen.getByText('Search failed: Brave Search refused the key. Answered without it.')
      expect(
        screen.getByText('An answer').compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(screen.queryByRole('list', { name: 'Sources' })).toBeNull()
    })

    it('an answer that filled the context lists no sources, but still says that a search failed', () => {
      const full = (search: object): Wire =>
        transcript([
          input(1, 'Hi'),
          answer(2, { search: search as TranscriptItem['search'], stats: stats({ contextFull: true }) })
        ])
      const { unmount } = show(
        full({ queries: ['q'], sources: [source(1, 'Alpha', 'https://alpha.example')] })
      )
      expect(screen.queryByText('Sources:')).toBeNull()
      expect(screen.queryByRole('list', { name: 'Sources' })).toBeNull()
      unmount()

      show(full({ queries: [], sources: [], failed: 'Brave Search refused the key.' }))
      expect(screen.getByText(/^Search failed: Brave Search refused the key\./)).toBeInTheDocument()
    })

    it('no sources shows no list', () => {
      show(searched({ queries: ['q'], sources: [] }))

      expect(screen.queryByText('Sources:')).toBeNull()
      expect(screen.queryByRole('list', { name: 'Sources' })).toBeNull()
    })

    it.each([
      ['with links', [{ from: 0, to: 9, source: 1, text: 'An answer from the page itself.' }]],
      ['without links', undefined]
    ])('an answer whose sentences are linked to its pages lists no sources, %s', (_name, links) => {
      show(
        transcript([
          input(1, 'Hi'),
          answer(2, {
            links,
            search: {
              queries: ['q'],
              sources: [source(1, 'Alpha', 'https://alpha.example')],
              linked: true
            } as TranscriptItem['search']
          })
        ])
      )

      expect(screen.getByText('An answer')).toBeInTheDocument()
      expect(screen.queryByText('Sources:')).toBeNull()
      expect(screen.queryByRole('list', { name: 'Sources' })).toBeNull()
    })

    it('a linked search that failed still says so', () => {
      show(searched({ queries: [], sources: [], failed: 'Brave Search refused the key.', linked: true }))

      expect(screen.getByText(/^Search failed: Brave Search refused the key\./)).toBeInTheDocument()
    })

    it('links in the text of a linked answer only the pages the search found', () => {
      show(
        transcript([
          input(1, 'Hi'),
          answer(2, {
            parts: [{ kind: 'text', text: 'See [fake](https://fake.example).' }],
            search: {
              queries: ['q'],
              sources: [source(1, 'Alpha', 'https://alpha.example/a')],
              linked: true
            } as TranscriptItem['search']
          })
        ])
      )

      expect(screen.getByText(/fake/)).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'fake' })).toBeNull()
    })

    it('links in the text only the pages the search found', () => {
      show(
        transcript([
          input(1, 'Hi'),
          answer(2, {
            parts: [
              { kind: 'text', text: 'See [real](https://alpha.example/a) and [fake](https://fake.example).' }
            ],
            search: {
              queries: ['q'],
              sources: [source(1, 'Alpha', 'https://alpha.example/a')]
            } as TranscriptItem['search']
          })
        ])
      )

      expect(screen.getByRole('link', { name: 'real' })).toHaveAttribute('href', 'https://alpha.example/a')
      expect(screen.queryByRole('link', { name: 'fake' })).toBeNull()
    })

    it('a javascript: source is not a link', () => {
      show(searched({ queries: ['q'], sources: [source(1, 'Bad', 'javascript:alert(1)')] }))

      expect(screen.queryByRole('link', { name: 'Bad' })).toBeNull()
      expect(within(screen.getByRole('list', { name: 'Sources' })).getByText('Bad')).toBeInTheDocument()
    })

    it('live: shows each stage, then the text, keeping the sources for the finished answer', () => {
      const running = run({ state: 'running' })
      const { push } = show(transcript([input(1, 'Hi')], [running], running))

      push(frame('search.progress', { chatId: 'c1', stage: 'queries' }))
      expect(screen.getByText('Writing searches…')).toBeInTheDocument()
      push(frame('search.progress', { chatId: 'c1', stage: 'searching' }))
      expect(screen.getByText('Searching…')).toBeInTheDocument()
      push(frame('search.progress', { chatId: 'c1', stage: 'reading', pages: 3 }))
      expect(screen.getByText('Reading 3 pages…')).toBeInTheDocument()

      push(
        frame('search.completed', {
          chatId: 'c1',
          inputSeq: 1,
          queries: ['q'],
          sources: [source(1, 'Alpha', 'https://alpha.example')]
        })
      )
      expect(screen.queryByText('Reading 3 pages…')).toBeNull()
      expect(screen.queryByText(/Searched/)).toBeNull()
      expect(screen.queryByRole('list', { name: 'Sources' })).toBeNull()

      push(frame('message.delta', { text: 'Hello', n: 1 }))
      expect(screen.getByText('Hello')).toBeInTheDocument()
      expect(screen.queryByRole('list', { name: 'Sources' })).toBeNull()
    })

    it('live: the model loading line wins over the search line', () => {
      const running = run({ state: 'running' })
      const { push } = show(transcript([input(1, 'Hi')], [running], running), { modelLoading: true })

      push(frame('search.progress', { chatId: 'c1', stage: 'searching' }))

      expect(screen.getByText('Loading tiny…')).toBeInTheDocument()
      expect(screen.queryByText('Searching…')).toBeNull()
    })
  })

  it('copies only the text of an answer', async () => {
    show(
      transcript([
        input(1, 'Hi'),
        answer(2, {
          parts: [
            { kind: 'reasoning', text: 'secret' },
            { kind: 'text', text: 'Hello ' },
            { kind: 'text', text: 'world' }
          ]
        })
      ])
    )

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy answer' }))
    })

    expect(writeText).toHaveBeenCalledWith('Hello world')
  })

  it('hints an idle Edit by its name, without a description', async () => {
    show(transcript([input(1, 'A'), answer(2)]))
    const edit = screen.getByRole('button', { name: 'Edit message' })

    expect(await showHint(edit)).toHaveTextContent(/^Edit$/)
    expect(edit).not.toHaveAttribute('aria-description')
  })

  it('keeps the Copy hint open after a click and reads Copied', async () => {
    show(transcript([input(1, 'A'), answer(2, { parts: [{ kind: 'text', text: 'Hello' }] })]))
    const copy = screen.getByRole('button', { name: 'Copy answer' })
    await showHint(copy)

    await act(async () => {
      fireEvent.click(copy)
    })

    await waitFor(() => expect(hintShown()).toHaveTextContent('Copied'))
  })

  it('shows the speed with the full stats line as its hint, and nothing for no speed', () => {
    show(
      transcript([
        input(1, 'A'),
        answer(2),
        input(3, 'B'),
        answer(4, { stats: stats({ exact: false, tokensPerSecond: 0, durationMs: 1200 }) })
      ])
    )

    const speed = screen.getByText('38 tok/s')
    expect(speed).toHaveAttribute('aria-description', '38 tok/s · 412 in · 286 out · 7.5 s')
    expect(speed).not.toHaveAttribute('title')
    expect(screen.getAllByText(/tok\/s/)).toHaveLength(1)
  })

  it.each([
    ['the last idle answer', 'Copy answer', 4, ['Copy answer', 'Regenerate answer', 'Branch from here']],
    ['an earlier answer', 'Copy answer', 2, ['Copy answer', 'Branch from here']]
  ])('gives %s its actions', (_name, _first, seq, names) => {
    show(transcript([input(1, 'A'), answer(2), input(3, 'B'), answer(4)]))
    const copies = screen.getAllByRole('button', { name: 'Copy answer' })
    expect(copies).toHaveLength(2)
    const row = copies[seq === 4 ? 1 : 0].parentElement as HTMLElement
    expect(
      within(row)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'))
    ).toEqual(names)
    expect(within(row).getAllByText('38 tok/s')).toHaveLength(1)
  })

  it('gives each input that starts a run Edit, and an input queued into a run Copy only', () => {
    show(
      transcript(
        [input(1, 'A'), answer(2), input(3, 'B'), answer(4), input(5, 'C', 'r2'), answer(6, {}, 'r2')],
        [run(), run({ id: 'r2' })]
      )
    )
    const rows = screen
      .getAllByRole('button', { name: 'Copy message' })
      .map((button) => button.parentElement as HTMLElement)
    expect(rows).toHaveLength(3)
    expect(within(rows[0]).getByRole('button', { name: 'Edit message' })).toBeInTheDocument()
    expect(within(rows[1]).queryByRole('button', { name: 'Edit message' })).toBeNull()
    expect(within(rows[2]).getByRole('button', { name: 'Edit message' })).toBeInTheDocument()
  })

  it("shows each input's and answer's age, and the full date as its hint", () => {
    const now = new Date('2026-06-01T12:00:00Z').getTime()
    vi.useFakeTimers({ toFake: ['Date', 'requestAnimationFrame', 'cancelAnimationFrame'] })
    vi.setSystemTime(now)
    const inputTime = now - 5 * 60_000
    const answerTime = now - 30_000
    show(transcript([{ ...input(1, 'Hi'), time: inputTime }, answer(2, { time: answerTime })]))

    const five = screen.getByText('5 minutes ago')
    const justNow = screen.getByText('just now')
    expect(five.tagName).toBe('TIME')
    expect(five).toHaveAttribute('aria-description', fullTime(inputTime))
    expect(justNow).toHaveAttribute('aria-description', fullTime(answerTime))
    expect(five).not.toHaveAttribute('title')
    expect(justNow).not.toHaveAttribute('title')
  })

  it('updates the age once a minute', () => {
    const now = new Date('2026-06-01T12:00:00Z').getTime()
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'requestAnimationFrame'] })
    vi.setSystemTime(now)
    show(transcript([input(1, 'Hi'), answer(2, { time: now })]))
    expect(screen.getByText('just now')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(screen.getByText('1 minute ago')).toBeInTheDocument()
  })

  describe("a sent message's prompt names", () => {
    const summaryPrompt = { name: 'summary', text: 'Five **points**' }
    const named = (text: string): TranscriptItem => ({ ...input(1, text), prompts: [summaryPrompt] })
    const names = (): HTMLElement[] =>
      screen.queryAllByRole('button', { name: "/summary, show the prompt's text" })
    const bubble = (): Element => document.querySelector('[data-find]')!

    it('marks the name and leaves the text as typed', () => {
      show(transcript([named('read /Summary, please')]))

      expect(screen.getAllByRole('button', { name: /show the prompt's text/ })).toHaveLength(1)
      expect(names()).toHaveLength(1)
      expect(bubble().textContent).toBe('read /Summary, please')
    })

    it('gives a name used twice the same text behind both', async () => {
      show(transcript([named('/summary then /summary')]))
      expect(names()).toHaveLength(2)

      for (const name of names()) {
        fireEvent.click(name)
        const dialog = await screen.findByRole('dialog', { name: '/summary' })
        expect(within(dialog).getByText('Five **points**')).toBeInTheDocument()
        fireEvent.click(name)
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      }
    })

    it('marks nothing in a message without prompts', () => {
      show(transcript([input(1, 'read /summary')]))

      expect(screen.queryByRole('button', { name: /show the prompt's text/ })).toBeNull()
      expect(bubble().textContent).toBe('read /summary')
    })

    it('copies the text as typed', async () => {
      show(transcript([named('read /Summary, please')]))

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
      })

      expect(writeText).toHaveBeenCalledWith('read /Summary, please')
    })

    it('is found across the name', () => {
      show(transcript([named('read /summary please')]))

      const ranges = textRanges(bubble(), 'read /summary')

      expect(ranges.map((range) => range.toString())).toEqual(['read /summary'])
    })
  })

  it('shows Copy on every message without hover', () => {
    show(transcript([input(1, 'Hi'), answer(2)]))

    expect(screen.getByRole('button', { name: 'Copy answer' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Copy message' })).toBeVisible()
  })

  it('copies the input text and names the button Copied for 1.5 s', async () => {
    show(transcript([input(1, 'Hello there')]))
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame']
    })

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
    })
    expect(writeText).toHaveBeenCalledWith('Hello there')
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(1499)
    })
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.getByRole('button', { name: 'Copy message' })).toBeInTheDocument()
  })

  it('ends a stopped partial answer with "Stopped", but not a failed one', () => {
    const { unmount } = show(
      transcript([input(1, 'Hi'), answer(2, { partial: true })], [run({ state: 'stopped' })])
    )
    expect(screen.getByText('Stopped')).toBeInTheDocument()
    unmount()

    show(
      transcript(
        [input(1, 'Hi'), answer(2, { partial: true, failed: true })],
        [run({ state: 'failed', error: { code: 'backend_failed', message: 'The model stopped answering.' } })]
      )
    )
    expect(screen.queryByText('Stopped')).toBeNull()
  })

  describe('an answer that reached its longest length', () => {
    const line = 'Stopped: it reached the longest answer set for this chat'

    it.each([
      ['partial', { partial: true }],
      ['partial and looped', { partial: true, stats: stats({ truncated: true, looped: true }) }],
      ['with only reasoning', { parts: [{ kind: 'reasoning', text: 'Hmm' }] }]
    ] as const)('says so, and nothing else, when %s', (_name, overrides) => {
      show(
        transcript([
          input(1, 'Hi'),
          answer(2, { stats: stats({ truncated: true }), ...overrides } as Partial<TranscriptItem>)
        ])
      )

      expect(screen.getByText(line)).toBeInTheDocument()
      expect(screen.queryByText('Stopped')).toBeNull()
      expect(screen.queryByText(/kept repeating/)).toBeNull()
    })

    it('leaves a partial answer without it as "Stopped"', () => {
      show(transcript([input(1, 'Hi'), answer(2, { partial: true })]))

      expect(screen.getByText('Stopped')).toBeInTheDocument()
      expect(screen.queryByText(line)).toBeNull()
    })
  })

  describe('an answer that filled the context', () => {
    it.each([
      ['with text', {}, /^Stopped: the model's context is full$/],
      [
        'that also looped',
        { stats: stats({ contextFull: true, looped: true }) },
        /^Stopped: the model's context is full$/
      ],
      [
        'with only reasoning',
        { parts: [{ kind: 'reasoning', text: 'Hmm' }] },
        /^Stopped: thinking used up the model's context\. A larger context or a thinking budget/
      ]
    ] as const)('says so, and nothing else, %s', (_name, overrides, line) => {
      show(
        transcript([
          input(1, 'Hi'),
          answer(2, { stats: stats({ contextFull: true }), ...overrides } as Partial<TranscriptItem>)
        ])
      )

      expect(screen.getAllByText(/^(Stopped|The model started repeating)/)).toHaveLength(1)
      expect(screen.getByText(line)).toBeInTheDocument()
    })
  })

  it('shows what a summary saved and opens to its text', () => {
    show(
      transcript([
        summary(1, { tokensBefore: 18637, tokensAfter: 2150, text: 'The **gist**' }),
        input(2, 'Hi')
      ])
    )

    const line = screen.getByRole('button', { name: 'Earlier messages summarised · 18k → 2.1k tokens' })
    expect(line).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(line)
    expect(line).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('gist')).toBeInTheDocument()
    fireEvent.click(line)
    expect(line).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('gist')).toBeNull()
  })

  it('shows the focus above the summary text when the line is opened', () => {
    show(transcript([summary(1, { text: 'The **gist**', focus: 'dates' }), input(2, 'Hi')]))
    expect(screen.queryByText('Focus: dates')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Earlier messages summarised/ }))

    const focus = screen.getByText('Focus: dates')
    expect(focus.compareDocumentPosition(screen.getByText('gist'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('shows no focus line for a summary without a focus', () => {
    show(transcript([summary(1, { text: 'The **gist**' }), input(2, 'Hi')]))

    fireEvent.click(screen.getByRole('button', { name: /Earlier messages summarised/ }))

    expect(screen.getByText('gist')).toBeInTheDocument()
    expect(screen.queryByText(/Focus:/)).toBeNull()
  })

  it('reads just "Earlier messages summarised" for a summary without token numbers', () => {
    show(transcript([summary(1), input(2, 'Hi')]))

    expect(screen.getByRole('button', { name: 'Earlier messages summarised' })).toBeInTheDocument()
  })

  it('says "Summarising earlier messages…" while a compact run has no summary', () => {
    const compacting = run({ id: 'r2', state: 'running', action: 'compact' })
    show(
      transcript([input(1, 'Hi'), answer(2), request(3, 'pending', 'r2')], [run(), compacting], compacting)
    )

    expect(screen.getByText('Summarising earlier messages…')).toBeInTheDocument()
  })

  it('keeps Regenerate on the last answer after a compact-only run', () => {
    const compact = run({ id: 'r2', action: 'compact' })
    show(transcript([input(1, 'Hi'), answer(2), summary(3, { runId: 'r2' })], [run(), compact]))

    expect(screen.getByRole('button', { name: 'Regenerate answer' })).toBeInTheDocument()
  })

  it('shows a failed compact request without Retry, and the answer before it keeps Regenerate', () => {
    const error = { code: 'summary_failed', message: "The earlier messages couldn't be summarised." }
    const failed = run({ id: 'r2', action: 'compact', state: 'failed', error })
    show(transcript([input(1, 'Hi'), answer(2), request(3, 'failed', 'r2', { error })], [run(), failed]))

    expect(screen.getByText("The earlier messages couldn't be summarised.")).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Regenerate answer' })).toBeInTheDocument()
  })

  it('says when the log could not be opened', async () => {
    render(<MessageRegion expanded={false} />)
    const { platform } = show(
      transcript(
        [input(1, 'Hi')],
        [run({ state: 'failed', error: { code: 'model_load_failed', message: 'The model could not load.' } })]
      )
    )
    platform.core.openCoreLog.mockRejectedValue(new Error('no'))

    fireEvent.click(screen.getByRole('button', { name: 'Open log' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open the log")
  })

  it('offers Continue for an interrupted run and model settings only for failures they fix', () => {
    const paused = run({ state: 'interrupted' })
    const first = show(transcript([input(1, 'Hi')], [paused], paused))
    expect(screen.getByText('Cut off when OpenVatra stopped')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(first.onContinue).toHaveBeenCalledWith('r1')
    first.unmount()

    const loadFailed = show(
      transcript(
        [input(1, 'Hi')],
        [run({ state: 'failed', error: { code: 'model_load_failed', message: 'The model could not load.' } })]
      )
    )
    expect(screen.getByText('The model could not load.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open model settings' }))
    expect(loadFailed.onOpenModelSettings).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Open log' }))
    expect(loadFailed.platform.core.openCoreLog).toHaveBeenCalledOnce()
    loadFailed.unmount()

    const webHost = show(
      transcript(
        [input(1, 'Hi')],
        [run({ state: 'failed', error: { code: 'model_load_failed', message: 'The model could not load.' } })]
      ),
      { omit: ['openCoreLog'] }
    )
    expect(screen.getByRole('button', { name: 'Open model settings' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open log' })).toBeNull()
    webHost.unmount()

    show(
      transcript(
        [input(1, 'Hi')],
        [run({ state: 'failed', error: { code: 'backend_failed', message: 'The model stopped answering.' } })]
      )
    )
    expect(screen.getByText('The model stopped answering.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open model settings' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open log' })).toBeNull()
  })

  it('offers Regenerate under the last answer only, and not while a run is active', () => {
    const two = [input(1, 'A'), answer(2), input(3, 'B'), answer(4)]
    const idle = show(transcript(two))
    expect(screen.getAllByRole('button', { name: 'Regenerate answer' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate answer' }))
    expect(idle.onRegenerate).toHaveBeenCalled()
    idle.unmount()

    const running = run({ state: 'running' })
    show(transcript([...two, input(5, 'C')], [running], running))
    expect(screen.queryByRole('button', { name: 'Regenerate answer' })).toBeNull()
    const edit = screen.getByRole('button', { name: 'Edit message' })
    expect(edit).toHaveAttribute('aria-disabled', 'true')
    expect(edit).toHaveAttribute('aria-description', 'Stop the answer first')
    expect(edit).not.toHaveAttribute('title')
    fireEvent.click(edit)
    expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull()
  })

  it('offers Retry, not Regenerate, for a failed last turn', () => {
    const failed = show(
      transcript(
        [input(1, 'Hi'), answer(2, { partial: true, failed: true })],
        [run({ state: 'failed', error: { code: 'backend_failed', message: 'The model stopped answering.' } })]
      )
    )

    expect(screen.queryByRole('button', { name: 'Regenerate answer' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(failed.onRegenerate).toHaveBeenCalled()
  })

  describe('searching the web for an answer', () => {
    const globe = { name: 'Search the web for this answer' }

    it('offers it under the last answer without a search only, and a click calls it once', () => {
      const onSearchWeb = vi.fn<() => void>()
      show(transcript([input(1, 'A'), answer(2), input(3, 'B'), answer(4)]), { onSearchWeb })

      expect(screen.getAllByRole('button', globe)).toHaveLength(1)
      const button = screen.getByRole('button', globe)
      const regenerate = screen.getByRole('button', { name: 'Regenerate answer' })
      expect(regenerate.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      fireEvent.click(button)
      expect(onSearchWeb).toHaveBeenCalledTimes(1)
    })

    const running = run({ state: 'running' })
    const withSearch = (search: object): Wire =>
      transcript([input(1, 'Hi'), answer(2, { search: search as TranscriptItem['search'] })])
    const filesOnly: TranscriptItem = {
      ...input(1, ''),
      attachments: [{ id: 'a1', name: 'notes.txt', kind: 'text', size: 3 } as Attachment]
    }

    it.each<[string, Wire]>([
      ['while a run is active', transcript([input(1, 'A'), answer(2), input(3, 'B')], [running], running)],
      ['when the answer has a search', withSearch({ queries: ['q'], sources: [] })],
      ['when the search failed', withSearch({ queries: [], sources: [], failed: 'No key.' })],
      ['when the message has only files', transcript([filesOnly, answer(2)])]
    ])('offers none %s', (_name, wire) => {
      show(wire, { onSearchWeb: vi.fn<() => void>() })

      expect(screen.getByRole('button', { name: 'Copy answer' })).toBeInTheDocument()
      expect(screen.queryByRole('button', globe)).toBeNull()
    })

    it('offers none when no search can run', () => {
      show(transcript([input(1, 'Hi'), answer(2)]))

      expect(screen.getByRole('button', { name: 'Regenerate answer' })).toBeInTheDocument()
      expect(screen.queryByRole('button', globe)).toBeNull()
    })

    it('offers Retry and no search for a failed last turn', () => {
      show(
        transcript(
          [input(1, 'Hi'), answer(2, { partial: true, failed: true })],
          [
            run({
              state: 'failed',
              error: { code: 'backend_failed', message: 'The model stopped answering.' }
            })
          ]
        ),
        { onSearchWeb: vi.fn<() => void>() }
      )

      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
      expect(screen.queryByRole('button', globe)).toBeNull()
    })
  })

  describe('a quoted message', () => {
    const quoted = (): Wire =>
      transcript([{ ...input(1, 'Explain'), quotes: [{ text: 'line one\nline two' }] }, answer(2)])

    it('shows its quote above the text, clamped until clicked', () => {
      show(quoted())
      const quote = screen.getByRole('button', { name: /line one/ })
      expect(quote).toHaveAttribute('aria-expanded', 'false')
      fireEvent.click(quote)
      expect(quote).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByText('Explain')).toBeInTheDocument()
    })

    it('a reply shows under its quote, and a blank text shows no text element', () => {
      show(transcript([{ ...input(1, ' '), quotes: [{ text: 'q', reply: 'my reply' }] }, answer(2)]))
      const reply = screen.getByText('my reply')
      expect(reply).not.toHaveAttribute('data-quote')
      // The bubble holds the quote and the reply, and no text element.
      expect(reply.closest('.bg-bubble')?.querySelector('[data-quote]')).toBeNull()
    })

    it('Copy message of a blank text copies the replies', () => {
      show(
        transcript([
          {
            ...input(1, ''),
            quotes: [{ text: 'a', reply: 'one' }, { text: 'b' }, { text: 'c', reply: 'two' }]
          },
          answer(2)
        ])
      )
      fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
      expect(writeText).toHaveBeenCalledWith('one\n\ntwo')
    })

    it('Edit sends a blank text with a replied quote', async () => {
      const shown = show(transcript([{ ...input(1, ''), quotes: [{ text: 'q', reply: 'why' }] }, answer(2)]))
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      expect(shown.onEdit).toHaveBeenCalledWith('r1', '', [{ text: 'q', reply: 'why' }], [])
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull())
    })

    it('Copy message copies the text without the quote', () => {
      show(quoted())
      fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
      expect(writeText).toHaveBeenCalledWith('Explain')
    })

    it('Edit shows the quote, and Send passes it', async () => {
      const shown = show(quoted())
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      expect(screen.getByRole('button', { name: 'Remove quote' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      expect(shown.onEdit).toHaveBeenCalledWith('r1', 'Explain', [{ text: 'line one\nline two' }], [])
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull())
    })

    it('Remove quote in the editor sends without it', async () => {
      const shown = show(quoted())
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      fireEvent.click(screen.getByRole('button', { name: 'Remove quote' }))
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      expect(shown.onEdit).toHaveBeenCalledWith('r1', 'Explain', [], [])
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull())
    })
  })

  describe('a message with two quotes', () => {
    const two = (): Wire =>
      transcript([{ ...input(1, 'Explain'), quotes: [{ text: 'first' }, { text: 'second' }] }, answer(2)])

    it('two quotes in a bubble are two blocks, in order', () => {
      show(two())
      const blocks = screen.getAllByRole('button', { name: /first|second/ })
      expect(blocks.map((b) => b.textContent)).toEqual(['first', 'second'])
    })

    it('removing one of two quotes in the editor sends the other', async () => {
      const shown = show(two())
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      fireEvent.click(screen.getAllByRole('button', { name: 'Remove quote' })[0]!)
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      expect(shown.onEdit).toHaveBeenCalledWith('r1', 'Explain', [{ text: 'second' }], [])
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull())
    })
  })

  describe('editing the last message', () => {
    const two = (): Wire => transcript([input(1, 'B'), answer(2)])
    const editor = (): HTMLElement => screen.getByRole('textbox', { name: 'Edit message' })

    it('Esc restores the bubble', () => {
      show(two())
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      expect(editor()).toHaveValue('B')
      expect(editor()).toHaveFocus()
      fireEvent.keyDown(editor(), { key: 'Escape' })

      expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull()
      expect(screen.getByText('B')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Edit message' })).toHaveFocus()
    })

    it('Cancel restores the bubble and focuses its Edit button', () => {
      show(two())
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Edit message' })).toHaveFocus()
    })

    it('after Esc the Edit button has the focus also when a run has started meanwhile', () => {
      const running = run({ id: 'r2', state: 'running' })
      const { update } = show(two())
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      update(transcript([input(1, 'B'), answer(2)], [run(), running], running))

      fireEvent.keyDown(editor(), { key: 'Escape' })

      const edit = screen.getByRole('button', { name: 'Edit message' })
      expect(edit).toHaveFocus()
      expect(edit).toHaveAttribute('aria-disabled', 'true')
    })

    it('sends the new text with Enter, closes on success, and sends nothing when empty', async () => {
      const shown = show(two())
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))

      fireEvent.change(editor(), { target: { value: '  ' } })
      fireEvent.keyDown(editor(), { key: 'Enter' })
      expect(shown.onEdit).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()

      fireEvent.change(editor(), { target: { value: 'B2' } })
      fireEvent.keyDown(editor(), { key: 'Enter', shiftKey: true })
      expect(shown.onEdit).not.toHaveBeenCalled()
      fireEvent.keyDown(editor(), { key: 'Enter' })

      expect(shown.onEdit).toHaveBeenCalledWith('r1', 'B2', [], [])
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull())
    })

    it('stays open with its text when sending fails', async () => {
      const onEdit = vi
        .fn<(runId: string, text: string, quotes: Quote[], attachments: string[]) => Promise<void>>()
        .mockRejectedValue(new Error('no'))
      show(two(), { onEdit })
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      fireEvent.change(editor(), { target: { value: 'B2' } })

      fireEvent.click(screen.getByRole('button', { name: 'Send' }))

      await waitFor(() => expect(editor()).not.toBeDisabled())
      expect(editor()).toHaveValue('B2')
    })

    it('says why it was refused, until the text changes', async () => {
      const onEdit = vi
        .fn<(runId: string, text: string, quotes: Quote[], attachments: string[]) => Promise<void>>()
        .mockRejectedValue(new Error('No chat model is installed.'))
      show(two(), { onEdit })
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      fireEvent.change(editor(), { target: { value: 'B2' } })

      fireEvent.keyDown(editor(), { key: 'Enter' })

      expect(await screen.findByRole('alert')).toHaveTextContent('No chat model is installed.')
      expect(editor()).toHaveValue('B2')

      fireEvent.change(editor(), { target: { value: 'B3' } })
      expect(screen.queryByRole('alert')).toBeNull()
    })

    const refusing = (): Mock<
      (runId: string, text: string, quotes: Quote[], attachments: string[]) => Promise<void>
    > =>
      vi
        .fn<(runId: string, text: string, quotes: Quote[], attachments: string[]) => Promise<void>>()
        .mockRejectedValue(new Error('No chat model is installed.'))

    it('keeps the fade after a refusal, with the line in the row of Send', async () => {
      show(transcript([input(1, 'B'), answer(2), input(3, 'C', 'r2')], [run(), run({ id: 'r2' })]), {
        onEdit: refusing()
      })
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit message' })[0])

      fireEvent.keyDown(editor(), { key: 'Enter' })

      const alert = await screen.findByRole('alert')
      expect(alert.parentElement).toBe(screen.getByRole('button', { name: 'Send' }).parentElement)
      expect(document.querySelector('[data-entry="seq:2"]')).toHaveClass('opacity-40')
    })

    it('gives the field the focus again when it was lost while sending', async () => {
      show(two(), { onEdit: refusing() })
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))

      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      // jsdom leaves the focus on what is disabled; Chromium drops it.
      const copy = screen.getByRole('button', { name: 'Copy answer' })
      act(() => {
        copy.focus()
        copy.blur()
      })
      expect(document.body).toHaveFocus()
      await screen.findByRole('alert')

      expect(editor()).toHaveFocus()
    })

    it('leaves the focus on another button after a refusal', async () => {
      show(two(), { onEdit: refusing() })
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))

      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      const copy = screen.getByRole('button', { name: 'Copy answer' })
      act(() => copy.focus())
      await screen.findByRole('alert')

      expect(copy).toHaveFocus()
    })

    it('disables the field, the buttons and every remove while sending', () => {
      const notes: Attachment = {
        id: 'a1',
        kind: 'text',
        mime: 'text/markdown',
        name: 'notes.md',
        size: 2048,
        tokens: 512
      }
      show(
        transcript([{ ...input(1, 'B'), quotes: [{ text: 'quoted' }], attachments: [notes] }, answer(2)]),
        {
          onEdit: vi
            .fn<(runId: string, text: string, quotes: Quote[], attachments: string[]) => Promise<void>>()
            .mockReturnValue(new Promise(() => {}))
        }
      )
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      expect(screen.getByRole('button', { name: 'Remove notes.md' })).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Send' }))

      expect(editor()).toBeDisabled()
      for (const name of ['Cancel', 'Send', 'Remove quote']) {
        expect(screen.getByRole('button', { name })).toBeDisabled()
      }
      expect(screen.queryByRole('button', { name: 'Remove notes.md' })).toBeNull()
    })

    it('does not let a bubble rise in again after its edit is cancelled', () => {
      show(two(), { risingAfter: 0 })
      const bubble = (): Element => screen.getByText('B').closest('[data-entry]')!.firstElementChild!
      expect(bubble()).toHaveClass('animate-in')

      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      fireEvent.keyDown(editor(), { key: 'Escape' })

      expect(bubble()).not.toHaveClass('animate-in')
    })

    const prompt = (name: string): PromptItem => ({
      name,
      body: `The ${name} text`,
      description: '',
      persona: false,
      updatedAt: 0
    })
    const offered = [prompt('summary'), prompt('tutor')]

    it.each([
      ['the names it is given', [prompt('summary')], ['/summary']],
      ['nothing without names', undefined, []]
    ])('marks %s', (_, prompts, marks) => {
      show(two(), { prompts })
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))

      fireEvent.change(editor(), { target: { value: 'read /summary and /other' } })

      const spans = editor().parentElement!.querySelectorAll('[aria-hidden="true"] > span')
      expect([...spans].map((span) => span.textContent)).toEqual(marks)
    })

    /** A change by hand, which leaves the caret at its end. */
    const type = (text: string): void => {
      fireEvent.change(editor(), {
        target: { value: text, selectionStart: text.length, selectionEnd: text.length }
      })
    }
    const key = (name: string, init: object = {}): boolean =>
      fireEvent.keyDown(editor(), { key: name, ...init })
    const menu = (): HTMLElement | null => screen.queryByRole('listbox')
    const rows = (): (string | null)[] => screen.queryAllByRole('option').map((option) => option.textContent)

    function edit(options: Parameters<typeof show>[1] = { prompts: offered }): Shown {
      const shown = show(two(), options)
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
      return shown
    }

    it('lists the prompts on "/", outside the transcript, and points the textbox at the active row', () => {
      edit()

      type('see /')

      expect(rows()).toEqual(['/summary', '/tutor'])
      expect(menu()!.closest('[data-entry]')).toBeNull()
      expect(editor()).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[0].id)
    })

    it('closes the menu on the first Esc and cancels on the next', () => {
      edit()
      type('see /')

      key('Escape')

      expect(menu()).toBeNull()
      expect(editor()).toHaveValue('see /')

      key('Escape')

      expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull()
      expect(screen.getByText('B')).toBeInTheDocument()
    })

    it('picks with Enter and sends with the next one', () => {
      const shown = edit()
      type('/sum')

      key('Enter')

      expect(editor()).toHaveValue('/summary ')
      expect(shown.onEdit).not.toHaveBeenCalled()

      key('Enter')

      expect(shown.onEdit).toHaveBeenCalledWith('r1', '/summary ', [], [])
    })

    it('picks a name typed whole with Enter instead of sending', () => {
      const shown = edit()
      type('/summary')

      key('Enter')

      expect(editor()).toHaveValue('/summary ')
      expect(menu()).toBeNull()
      expect(shown.onEdit).not.toHaveBeenCalled()
    })

    it('moves with the arrows, and a click picks too', () => {
      edit()
      type('/')

      key('ArrowDown')
      key('Enter')

      expect(editor()).toHaveValue('/tutor ')

      type('/')
      fireEvent.click(screen.getByRole('option', { name: /^\/summary/ }))

      expect(editor()).toHaveValue('/summary ')
    })

    it('leaves the keys of an input method alone', () => {
      const shown = edit()
      type('/')

      key('Escape', { isComposing: true })
      key('Enter', { isComposing: true })

      expect(rows()).toEqual(['/summary', '/tutor'])
      expect(editor()).toHaveValue('/')
      expect(shown.onEdit).not.toHaveBeenCalled()
    })

    it.each([
      ['without prompts', undefined],
      ['with an empty list', []]
    ])('shows no listbox on "/" %s', (_, prompts) => {
      edit({ prompts })

      type('/')

      expect(menu()).toBeNull()
    })

    it('shows no menu for a name the editor opens on, only once something is typed', () => {
      show(transcript([input(1, 'read /summary'), answer(2)]), { prompts: offered })
      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))

      expect(editor()).toHaveValue('read /summary')
      expect(menu()).toBeNull()

      type('read /summar')

      expect(menu()).not.toBeNull()
    })

    it('closes the menu when the focus leaves the field, not when only the window loses it', () => {
      edit()
      type('/')

      fireEvent.blur(editor())

      expect(editor()).toHaveFocus()
      expect(menu()).not.toBeNull()

      act(() => screen.getByRole('button', { name: 'Cancel' }).focus())

      expect(menu()).toBeNull()
    })

    it("takes a refusal's line away when a prompt is picked", async () => {
      const onEdit = vi
        .fn<(runId: string, text: string, quotes: Quote[], attachments: string[]) => Promise<void>>()
        .mockRejectedValue(new Error('No chat model is installed.'))
      edit({ prompts: offered, onEdit })
      type('/sum')
      fireEvent.click(screen.getByRole('button', { name: 'Send' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('No chat model is installed.')

      key('Enter')

      expect(editor()).toHaveValue('/summary ')
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('says once that a "/word" begins, not for its further letters', () => {
      const onSlash = vi.fn<() => void>()
      edit({ prompts: offered, onSlash })

      type('see /')
      type('see /s')
      type('see /su')

      expect(onSlash).toHaveBeenCalledTimes(1)
    })

    /** The chat's scroller, with the sibling an overlay scrollbar is, the menu open in the editor. */
    function scrolling(): Shown & { scroller: HTMLElement; bar: HTMLElement } {
      const area = document.createElement('div')
      const scroller = document.createElement('div')
      const bar = document.createElement('div')
      area.append(scroller, bar)
      document.body.append(area)
      areas.push(area)
      const shown = edit({ prompts: offered, scroller: { current: scroller } })
      type('see /')
      editor().focus()
      return { ...shown, scroller, bar }
    }

    const areas: HTMLElement[] = []
    // Only these: React takes its own out of the body.
    afterEach(() => {
      for (const area of areas.splice(0)) area.remove()
    })

    interface Parts {
      scroller: HTMLElement
      bar: HTMLElement
    }

    it.each<[string, (parts: Parts) => unknown]>([
      ['a wheel over the chat', ({ scroller }) => fireEvent.wheel(scroller)],
      ['a wheel over the scrollbar', ({ bar }) => fireEvent.wheel(bar)],
      ['a press on the scrollbar', ({ bar }) => fireEvent.pointerDown(bar, { button: 0 })],
      ['a middle press on the chat', ({ scroller }) => fireEvent.pointerDown(scroller, { button: 1 })],
      ['a touch drag', ({ scroller }) => fireEvent.touchMove(scroller)],
      ['Page Up', () => key('PageUp')],
      ['Page Down', () => key('PageDown')]
    ])('closes the menu when %s scrolls the chat', (_, gesture) => {
      const parts = scrolling()

      gesture(parts)
      fireEvent.scroll(parts.scroller)

      expect(menu()).toBeNull()
      expect(editor()).toHaveValue('see /')
      expect(editor()).toHaveFocus()
    })

    it.each<[string, (parts: Parts) => unknown]>([
      ['the chat moves by itself', ({ scroller }) => fireEvent.scroll(scroller)],
      ['a wheel moves nothing', ({ scroller }) => fireEvent.wheel(scroller)],
      [
        'the chat moves after a plain press',
        ({ scroller }) => {
          fireEvent.pointerDown(scroller, { button: 0 })
          fireEvent.scroll(scroller)
        }
      ],
      [
        'typing moves the chat after a wheel',
        ({ scroller }) => {
          fireEvent.wheel(scroller)
          type('see /s')
          fireEvent.scroll(scroller)
        }
      ],
      [
        'the chat moves after a wheel over the menu',
        ({ scroller }) => {
          fireEvent.wheel(screen.getByRole('listbox'))
          fireEvent.scroll(scroller)
        }
      ]
    ])('keeps the menu when %s', (_, act) => {
      const parts = scrolling()

      act(parts)

      expect(menu()).not.toBeNull()
    })

    it('opens the menu again on a further letter after scrolling closed it', () => {
      const { scroller } = scrolling()
      fireEvent.wheel(scroller)
      fireEvent.scroll(scroller)
      expect(menu()).toBeNull()

      type('see /s')

      expect(menu()).not.toBeNull()
    })

    it('cancels with Esc after scrolling closed the menu', () => {
      const { scroller } = scrolling()
      fireEvent.wheel(scroller)
      fireEvent.scroll(scroller)

      key('Escape')

      expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull()
    })

    it('sends with Enter after scrolling closed the menu', () => {
      const shown = scrolling()
      fireEvent.wheel(shown.scroller)
      fireEvent.scroll(shown.scroller)

      key('Enter')

      expect(shown.onEdit).toHaveBeenCalledWith('r1', 'see /', [], [])
    })
  })

  describe('editing any message that starts a run', () => {
    const twoRuns = (): Wire =>
      transcript(
        [input(1, 'A'), answer(2), input(3, 'C', 'r2'), answer(4, {}, 'r2')],
        [run(), run({ id: 'r2' })]
      )
    const editor = (): HTMLElement => screen.getByRole('textbox', { name: 'Edit message' })

    const faded = (): boolean[] =>
      [...document.querySelectorAll('[data-entry]')].map((entry) => entry.classList.contains('opacity-40'))

    it('fades what comes after an edited message', async () => {
      const shown = show(twoRuns())

      fireEvent.click(screen.getAllByRole('button', { name: 'Edit message' })[0])
      expect(faded()).toEqual([false, true, true, true])
      expect(screen.queryByText(/Sending removes/)).toBeNull()
      fireEvent.keyDown(editor(), { key: 'Escape' })
      expect(faded()).toEqual([false, false, false, false])

      fireEvent.click(screen.getAllByRole('button', { name: 'Edit message' })[1])
      expect(faded()).toEqual([false, false, false, true])
      fireEvent.keyDown(editor(), { key: 'Escape' })
      expect(faded()).toEqual([false, false, false, false])

      fireEvent.click(screen.getAllByRole('button', { name: 'Edit message' })[0])
      fireEvent.change(editor(), { target: { value: 'A2' } })
      fireEvent.keyDown(editor(), { key: 'Enter' })

      expect(shown.onEdit).toHaveBeenCalledWith('r1', 'A2', [], [])
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull())
    })

    it("fades a failed run's notice after the edited message", () => {
      show(
        transcript(
          [input(1, 'A')],
          [run({ state: 'failed', error: { code: 'backend_failed', message: 'It stopped.' } })]
        )
      )

      fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))

      expect(screen.getByText('It stopped.').closest('[data-entry]')).toHaveClass('opacity-40')
    })

    it('gives the focus to the Edit button of the message that was edited', () => {
      show(twoRuns())
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit message' })[0])

      fireEvent.keyDown(editor(), { key: 'Escape' })

      expect(screen.getAllByRole('button', { name: 'Edit message' })[0]).toHaveFocus()
    })

    it('one editor at a time', () => {
      show(twoRuns())
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit message' })[0])
      fireEvent.click(screen.getAllByRole('button', { name: 'Edit message' })[0])

      expect(screen.getAllByRole('textbox', { name: 'Edit message' })).toHaveLength(1)
      expect(editor()).toHaveValue('C')
      expect(editor()).toHaveFocus()
    })
  })

  describe('a message with files', () => {
    const notes: Attachment = {
      id: 'a1',
      kind: 'text',
      mime: 'text/markdown',
      name: 'notes.md',
      size: 2048,
      tokens: 512
    }
    const photo: Attachment = {
      id: 'p1',
      kind: 'image',
      mime: 'image/png',
      name: 'photo.png',
      size: 4096,
      tokens: 768
    }
    const withFiles = (text: string, files = [notes]): Wire =>
      transcript([{ ...input(1, text), attachments: files }, answer(2)])

    it('lists the files by name above the text', () => {
      show(withFiles('Read this'))
      const list = screen.getByRole('list', { name: 'Attached files' })
      expect(within(list).getByText('notes.md')).toBeInTheDocument()
      expect(within(list).queryByText('2 KB')).toBeNull()
      expect(screen.getByText('Read this')).toHaveAttribute('data-quote')
      expect(list.closest('[data-quote]')).toBeNull()
      expect(
        list.compareDocumentPosition(screen.getByText('Read this')) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    })

    it('a files-only message shows no text block', () => {
      const shown = show(withFiles(''))
      const message = shown.container.querySelector('[data-entry="seq:1"]')
      expect(message?.querySelector('[data-quote]')).toBeNull()
      expect(message?.querySelector('.bg-bubble')).toBeNull()
      expect(screen.getByRole('list', { name: 'Attached files' })).toBeInTheDocument()
    })

    it("a text file's chip hands the file over, and opens no dialog", () => {
      const { onOpenFile } = show(withFiles('Read this'))
      const chip = screen.getByRole('button', { name: 'Preview notes.md' })
      fireEvent.click(chip)
      expect(onOpenFile.mock.calls).toEqual([[notes, null, chip]])
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    describe('editing it', () => {
      const two = [notes, { ...notes, id: 'a2', name: 'b.txt' }]

      it('shows the files with a remove button, and Send keeps the others', async () => {
        const shown = show(withFiles('Read these', two))
        fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
        const list = screen.getByRole('list', { name: 'Attached files' })
        expect(within(list).getAllByRole('listitem')).toHaveLength(2)

        fireEvent.click(screen.getByRole('button', { name: 'Remove notes.md' }))
        fireEvent.click(screen.getByRole('button', { name: 'Send' }))
        expect(shown.onEdit).toHaveBeenCalledWith('r1', 'Read these', [], ['a2'])
        await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Edit message' })).toBeNull())
      })

      it('a files-only message is sendable with blank text', () => {
        const shown = show(withFiles(''))
        fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
        fireEvent.click(screen.getByRole('button', { name: 'Send' }))
        expect(shown.onEdit).toHaveBeenCalledWith('r1', '', [], ['a1'])
      })

      it("a files-only message isn't sendable after its only file is removed", () => {
        const shown = show(withFiles(''))
        fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
        fireEvent.click(screen.getByRole('button', { name: 'Remove notes.md' }))
        expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
        fireEvent.click(screen.getByRole('button', { name: 'Send' }))
        expect(shown.onEdit).not.toHaveBeenCalled()
      })
    })

    it('Copy message of a files-only message copies the names', () => {
      show(withFiles('', [notes, { ...notes, id: 'a2', name: 'b.txt' }]))
      fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
      expect(writeText).toHaveBeenCalledWith('notes.md\nb.txt')
    })

    describe('an image', () => {
      // A Node Blob: the fake core can send only that kind (jsdom's Blob would arrive as its text).
      const pixels = (): NodeBlob => new NodeBlob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })

      it('a sent message shows its thumbnail on the chip', async () => {
        const shown = show(withFiles('Look', [photo]))
        shown.coreHttp.respond('GET', '/api/attachments/p1/content', () => ({ status: 200, body: pixels() }))
        await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
        // The chip asked before core was connected, and a query that failed is only asked again on a new mount.
        fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
        const list = screen.getByRole('list', { name: 'Attached files' })
        await waitFor(() =>
          expect(list.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/png;base64,/)
        )
      })

      it('the Edit box keeps the thumbnail and the remove button', async () => {
        const shown = show(withFiles('Look', [photo]))
        shown.coreHttp.respond('GET', '/api/attachments/p1/content', () => ({ status: 200, body: pixels() }))
        await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
        fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))
        const list = screen.getByRole('list', { name: 'Attached files' })
        await waitFor(() =>
          expect(list.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/png;base64,/)
        )
        expect(screen.getByRole('button', { name: 'Remove photo.png' })).toBeInTheDocument()
      })

      it('opens the picture from the editor, and Esc closes only the preview', async () => {
        const shown = show(withFiles('Look', [photo]))
        shown.coreHttp.respond('GET', '/api/attachments/p1/content', () => ({ status: 200, body: pixels() }))
        await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
        fireEvent.click(screen.getByRole('button', { name: 'Edit message' }))

        fireEvent.click(screen.getByRole('button', { name: 'Preview photo.png' }))

        const dialog = await screen.findByRole('dialog', { name: 'photo.png' })
        fireEvent.keyDown(dialog, { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
        expect(screen.getByRole('textbox', { name: 'Edit message' })).toBeInTheDocument()
      })

      it('opens the whole picture in the preview, and Esc closes it', async () => {
        const shown = show(withFiles('Look', [photo]))
        shown.coreHttp.respond('GET', '/api/attachments/p1/content', (request) => ({
          status: 200,
          body: new NodeBlob(
            [new Uint8Array(new URL(request.url).searchParams.has('thumb') ? [1, 2, 3] : [137, 80, 78, 71])],
            { type: 'image/png' }
          )
        }))
        await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
        fireEvent.click(screen.getByRole('button', { name: 'Preview photo.png' }))
        expect(shown.onOpenFile).not.toHaveBeenCalled()
        const dialog = await screen.findByRole('dialog', { name: 'photo.png' })
        expect(within(dialog).getByText('4 KB')).toBeInTheDocument()
        const picture = await within(dialog).findByRole('img', { name: 'photo.png' })
        expect(picture).toHaveAttribute('src', 'data:image/png;base64,iVBORw==')
        fireEvent.keyDown(dialog, { key: 'Escape' })
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      })

      it("says so when the picture can't be loaded", async () => {
        const shown = show(withFiles('Look', [photo]))
        shown.coreHttp.respond('GET', '/api/attachments/p1/content', () => ({
          status: 404,
          body: { error: 'not_found', message: 'gone' }
        }))
        await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
        fireEvent.click(screen.getByRole('button', { name: 'Preview photo.png' }))
        expect(await screen.findByText("Couldn't load this image.")).toBeInTheDocument()
      })
    })
  })

  describe('links to files', () => {
    const linkTo = (attachmentId: string): TranscriptItem =>
      answer(2, { links: [{ from: 0, to: 9, attachmentId, at: 3, len: 5, text: 'An answer' }] })
    const own: Attachment = {
      id: 'a1',
      kind: 'text',
      mime: 'text/plain',
      name: 'own.txt',
      size: 5,
      tokens: 2
    }
    const shared: Attachment = { ...own, id: 'f1', name: 'shared.txt' }
    const asked: TranscriptItem = { ...input(1, 'Which?'), attachments: [own] }
    const linked = (): HTMLElement | null => document.querySelector('[aria-description^="Closest passage"]')

    it.each([
      ["the project's", shared],
      ["the chat's own", own]
    ])('lead to %s', (_, file) => {
      const { onOpenFile } = show(transcript([asked, linkTo(file.id)]), { projectFiles: [shared] })

      expect(linked()).toHaveAttribute('aria-description', `Closest passage: ${file.name}`)
      expect(screen.getByText('An answer')).toBeInTheDocument()
      fireEvent.click(linked()!)

      expect(onOpenFile.mock.calls).toEqual([[file, { at: 3, len: 5 }, linked()]])
    })

    it.each([
      ['a file the project no longer has', [{ ...shared, id: 'f2' }]],
      ['a chat outside a project', undefined]
    ])('are not drawn for %s', (_, projectFiles) => {
      show(transcript([asked, linkTo('f1')]), { projectFiles })
      expect(screen.getByText('An answer')).toBeInTheDocument()
      expect(linked()).toBeNull()
    })
  })

  describe('branching', () => {
    const branches = (): HTMLElement[] => screen.queryAllByRole('button', { name: 'Branch from here' })

    it('offers Branch under every answer and passes the answer seq', () => {
      const shown = show(
        transcript(
          [input(1, 'A'), answer(2), input(3, 'C', 'r2'), answer(4, {}, 'r2')],
          [run(), run({ id: 'r2' })]
        )
      )

      expect(branches()).toHaveLength(2)
      fireEvent.click(branches()[0])
      expect(shown.onBranch).toHaveBeenCalledWith(2)
    })

    it('offers none under a failed answer, but one under a stopped answer', () => {
      const failed = show(
        transcript(
          [input(1, 'Hi'), answer(2, { partial: true, failed: true })],
          [
            run({
              state: 'failed',
              error: { code: 'backend_failed', message: 'The model stopped answering.' }
            })
          ]
        )
      )
      expect(branches()).toHaveLength(0)
      failed.unmount()

      show(transcript([input(1, 'Hi'), answer(2, { partial: true })]))
      expect(branches()).toHaveLength(1)
    })

    it('keeps Branch on the earlier answer while a run is answering, and none on the live one', () => {
      const running = run({ id: 'r2', state: 'running' })
      show(transcript([input(1, 'A'), answer(2), input(3, 'B', 'r2')], [run(), running], running))

      expect(branches()).toHaveLength(1)
    })
  })

  describe('rewinding', () => {
    const twoRuns = (): Wire =>
      transcript(
        [input(1, 'A'), answer(2), input(3, 'C', 'r2'), answer(4, {}, 'r2')],
        [run(), run({ id: 'r2' })]
      )
    const rewinds = (): HTMLElement[] => screen.getAllByRole('button', { name: 'Rewind message' })

    it('rewinds on the click, with no confirm', async () => {
      const shown = show(twoRuns())

      fireEvent.click(rewinds()[1])

      expect(shown.onRewind).toHaveBeenCalledWith('r2')
      expect(screen.queryByRole('dialog')).toBeNull()
      await waitFor(() => expect(rewinds()[1]).not.toBeDisabled())
    })

    it('is disabled while its rewind is pending', async () => {
      let finish = (): void => undefined
      const onRewind = vi.fn<(runId: string) => Promise<void>>(
        () => new Promise<void>((resolve) => (finish = resolve))
      )
      show(twoRuns(), { onRewind })

      fireEvent.click(rewinds()[0])
      expect(rewinds()[0]).toBeDisabled()
      fireEvent.click(rewinds()[0])
      expect(onRewind).toHaveBeenCalledTimes(1)

      finish()
      await waitFor(() => expect(rewinds()[0]).not.toBeDisabled())
    })

    it('waits while the chat answers', () => {
      const running = run({ state: 'running' })
      const shown = show(transcript([input(1, 'A'), input(2, 'B')], [running], running))

      const rewind = screen.getByRole('button', { name: 'Rewind message' })
      expect(rewind).toHaveAttribute('aria-disabled', 'true')
      expect(rewind).toHaveAttribute('aria-description', 'Stop the answer first')
      expect(rewind).not.toHaveAttribute('title')
      fireEvent.click(rewind)
      expect(shown.onRewind).not.toHaveBeenCalled()
    })

    it('an input queued into a run has no Rewind', () => {
      show(transcript([input(1, 'A'), answer(2), input(3, 'B'), answer(4)]))

      expect(rewinds()).toHaveLength(1)
    })
  })
})

describe('Transcript of a long chat', () => {
  // Eight turns of about 3,000 characters each: the window holds three of them.
  const turns = Array.from({ length: 8 }, (_, index) => index + 1)
  const long = transcript(
    turns.flatMap((n) => [
      input(n * 2 - 1, `Question ${n}`, `r${n}`),
      answer(n * 2, { parts: [{ kind: 'text', text: `Answer ${n} ` + 'word '.repeat(600) }] }, `r${n}`)
    ]),
    turns.map((n) => run({ id: `r${n}`, seq: n * 2 }))
  )
  const questions = (): string[] =>
    screen.queryAllByText(/^Question \d$/).map((bubble) => bubble.textContent ?? '')

  let nearTop = (): void => {}
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly callback: IntersectionObserverCallback) {}
        observe(): void {
          nearTop = () =>
            act(() => this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as never))
        }
        disconnect = vi.fn()
        unobserve = vi.fn()
        takeRecords(): IntersectionObserverEntry[] {
          return []
        }
      }
    )
  })

  it('renders the first question and every turn after it when its key is revealed', () => {
    show(long, { reveal: 'seq:1' })

    expect(questions()).toHaveLength(8)
    expect(questions()[0]).toBe('Question 1')
  })

  it('renders the same questions when the revealed key is already in the window', () => {
    show(long, { reveal: 'seq:13' })

    expect(questions()).toEqual(['Question 6', 'Question 7', 'Question 8'])
  })

  it('marks each entry with its key and an input bubble and a finished answer for find', () => {
    const { container } = show(long)

    expect(container.querySelector('[data-entry="seq:15"]')).not.toBeNull()
    expect(screen.getByText('Question 8').closest('[data-find]')).not.toBeNull()
    expect(container.querySelectorAll('[data-entry="seq:16"] [data-find]')).toHaveLength(1)
  })

  it('renders only its latest turns at first', () => {
    show(long)

    expect(questions()).toEqual(['Question 6', 'Question 7', 'Question 8'])
  })

  it('mounts the turns before them near the top, keeping the distance from the end', () => {
    // Each rendered turn is 500px tall; the reader is 300px down from the top.
    const box = document.createElement('div')
    let top = 300
    Object.defineProperty(box, 'scrollHeight', { get: () => questions().length * 500 })
    Object.defineProperty(box, 'scrollTop', { get: () => top, set: (value: number) => (top = value) })
    show(long, { scroller: { current: box } })

    nearTop()

    expect(questions()).toEqual([
      'Question 3',
      'Question 4',
      'Question 5',
      'Question 6',
      'Question 7',
      'Question 8'
    ])
    // 1,200px from the end before, so 1,800px down in the taller content.
    expect(top).toBe(1800)
    nearTop()
    expect(questions()).toHaveLength(8)
  })

  it('edits an earlier message once it is shown', () => {
    show(long)
    nearTop()

    const bubble = screen.getByText('Question 4').closest('.flex-col') as HTMLElement
    fireEvent.click(within(bubble).getByRole('button', { name: 'Edit message' }))

    expect(screen.getByRole('textbox', { name: 'Edit message' })).toHaveValue('Question 4')
  })

  it('shows the header only once the first entry is reached', () => {
    show(long, { header: <p>Branched from Original</p> })
    expect(screen.queryByText('Branched from Original')).toBeNull()

    nearTop()
    expect(screen.queryByText('Branched from Original')).toBeNull()
    nearTop()

    const header = screen.getByText('Branched from Original')
    expect(header.compareDocumentPosition(screen.getByText('Question 1'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
  })

  it('renders everything where nothing could load more', () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    show(long)

    expect(questions()).toHaveLength(8)
  })
})
