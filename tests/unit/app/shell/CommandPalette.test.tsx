import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { act } from '@testing-library/react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ChatBody, ChatItem, Transcript, TranscriptItem } from '@app/core/generated'
import { coreWrites } from '../../fakeCoreHttp'
import { routePath } from '@app/store/route'
import type { ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { selectRoute } from '@app/store/uiSlice'
import { renderWithStore } from '../../renderWithStore'

const model = (id: string): ModelInfo => ({
  id,
  state: 'stopped',
  busy: false,
  sizeBytes: 1024 ** 3,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: id,
  quant: null,
  tags: [],
  memory: null
})

function show(saved: Parameters<typeof renderWithStore>[1] = {}): ReturnType<typeof renderWithStore> {
  // A chat model, so the Chat tab shows the composer rather than the welcome card.
  return renderWithStore(<Shell />, saved, { models: [model('tiny')] })
}

const press = (key: string, init: KeyboardEventInit = { ctrlKey: true }): boolean =>
  fireEvent.keyDown(document.activeElement ?? window, { key, ...init })
const message = (): HTMLElement => screen.getByRole('textbox', { name: 'Message' })
const palette = (): HTMLElement => screen.getByRole('dialog', { name: 'Command palette' })
const search = (): HTMLElement => screen.getByRole('combobox', { name: 'Search commands' })
const optionNames = (): string[] =>
  within(palette())
    .queryAllByRole('option')
    .map((option) => option.textContent ?? '')
const type = (text: string): void => {
  fireEvent.change(search(), { target: { value: text } })
}

async function openFromComposer(): Promise<void> {
  const field = await screen.findByRole('textbox', { name: 'Message' })
  field.focus()
  press('k')
  await screen.findByRole('dialog', { name: 'Command palette' })
}

describe('CommandPalette', () => {
  it('opens from the message box with its groups in order', async () => {
    show()
    await openFromComposer()

    const groups = within(palette())
      .getAllByRole('group')
      .map((group) => group.getAttribute('aria-labelledby'))
      .map((id) => document.getElementById(id ?? '')?.textContent)
    expect(groups).toEqual(['Actions', 'Models', 'Settings'])
  })

  it('shows each row with its shortcut', async () => {
    show()
    await openFromComposer()

    expect(within(palette()).getByRole('option', { name: /^New chat/ })).toHaveTextContent('Ctrl+N')
    expect(within(palette()).getByRole('option', { name: /^Settings: General/ })).toHaveTextContent('Ctrl+,')
  })

  it('filters by label and says when nothing matches', async () => {
    show()
    await openFromComposer()

    type('dark')
    await waitFor(() => expect(optionNames()).toEqual(['Theme: Dark']))

    type('zzz')
    await waitFor(() => expect(optionNames()).toEqual([]))
    // Said once core has answered, after the pause.
    expect(await within(palette()).findByText('No results')).toBeInTheDocument()
  })

  it('runs the first match on Enter', async () => {
    const { store } = show({ lastRoute: 'chat/c1' })
    await screen.findByRole('button', { name: 'Search' })
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })

    type('new')
    await waitFor(() => expect(optionNames()).toEqual(['New chatCtrl+N', 'New temporary chatCtrl+Shift+N']))
    fireEvent.keyDown(search(), { key: 'Enter' })

    await waitFor(() => expect(selectRoute(store.getState())).toEqual({ tab: 'chat' }))
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument()
  })

  it('opens a new temporary chat', async () => {
    const { store } = show()
    await openFromComposer()

    type('temporary')
    await waitFor(() => expect(optionNames()).toEqual(['New temporary chatCtrl+Shift+N']))
    fireEvent.keyDown(search(), { key: 'Enter' })

    await waitFor(() => expect(selectRoute(store.getState())).toEqual({ tab: 'chat', temporary: true }))
  })

  it('opens Settings on a section and saves a theme', async () => {
    const { saveSettings } = show()
    await openFromComposer()

    fireEvent.click(within(palette()).getByRole('option', { name: /^Settings: Chat/ }))
    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    expect(within(settings).getByRole('heading', { name: 'Chat' })).toBeInTheDocument()

    fireEvent.keyDown(settings, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument())
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })
    fireEvent.click(within(palette()).getByRole('option', { name: /^Theme: Dark/ }))

    await waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ theme: 'dark' }))
  })

  it('opens Settings on Prompts', async () => {
    show()
    await openFromComposer()

    fireEvent.click(within(palette()).getByRole('option', { name: 'Settings: Prompts' }))

    const settings = await screen.findByRole('dialog', { name: 'Settings' })
    expect(within(settings).getByRole('heading', { level: 2, name: 'Prompts' })).toBeInTheDocument()
  })

  it('marks the saved theme as current', async () => {
    show({ theme: 'light' })
    await openFromComposer()

    expect(within(palette()).getByRole('option', { name: /^Theme: Light/ })).toHaveTextContent('Current')
    expect(within(palette()).getByRole('option', { name: /^Theme: Dark/ })).not.toHaveTextContent('Current')
  })

  it('closes on Esc with focus back in the message box, and on a second Ctrl+K', async () => {
    show()
    await openFromComposer()

    fireEvent.keyDown(search(), { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument()
    )
    expect(message()).toHaveFocus()

    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })
    press('k')
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument()
    )
  })

  it('does not open over the Settings dialog', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    const settings = await screen.findByRole('dialog', { name: 'Settings' })

    fireEvent.keyDown(settings, { key: 'k', ctrlKey: true })

    expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument()
  })
})

describe('CommandPalette chats', () => {
  const chat = (id: string, title: string): ChatItem => ({
    id,
    title,
    titleSource: 'auto',
    model: 'tiny',
    createdAt: 0,
    updatedAt: 0,
    activeRun: null
  })

  function showChats(chats: ChatItem[], hits: ChatItem[] = []): ReturnType<typeof renderWithStore> {
    const rendered = show()
    rendered.coreHttp.respond('GET', '/api/chats', (request) => ({
      body: { seq: 1, chats: new URL(request.url).searchParams.has('q') ? hits : chats }
    }))
    return rendered
  }

  const chatRows = (): string[] =>
    within(within(palette()).getByRole('group', { name: 'Chats' }))
      .getAllByRole('option')
      .map((option) => option.textContent ?? '')
  const searches = (rendered: ReturnType<typeof renderWithStore>): string[] =>
    rendered.coreHttp.requests
      .map((request) => new URL(request.url))
      .filter((url) => url.pathname === '/api/chats' && url.searchParams.has('q'))
      .map((url) => url.searchParams.get('q') ?? '')

  it('lists only the 8 newest chats, newest first', async () => {
    const chats = Array.from({ length: 10 }, (_, i) => chat(`c${i + 1}`, `Chat ${i + 1}`))
    showChats(chats)
    await screen.findByRole('textbox', { name: 'Message' })
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })

    await waitFor(() => expect(chatRows()).toHaveLength(8))
    expect(chatRows()).toEqual(chats.slice(0, 8).map((item) => item.title))
  })

  it('leaves archived chats out of the recent ones before taking 8', async () => {
    const chats = Array.from({ length: 10 }, (_, i) => chat(`c${i + 1}`, `Chat ${i + 1}`))
    showChats([{ ...chats[0]!, archivedAt: 1 }, ...chats.slice(1)])
    await screen.findByRole('textbox', { name: 'Message' })
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })

    await waitFor(() => expect(chatRows()).toHaveLength(8))
    expect(chatRows()).toEqual(chats.slice(1, 9).map((item) => item.title))
  })

  it('says which hit is archived', async () => {
    showChats([], [{ ...chat('c9', 'Weekend plans'), archivedAt: 1 }, chat('c8', 'Week ahead')])
    await screen.findByRole('textbox', { name: 'Message' })
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    type('week')
    act(() => vi.advanceTimersByTime(200))

    await vi.waitFor(() => expect(chatRows()).toEqual(['Weekend plansArchived', 'Week ahead']))
    vi.useRealTimers()
  })

  it('filters the recent chats by title for one character, without asking core', async () => {
    const rendered = showChats([chat('c1', 'Trip'), chat('c2', 'Pasta'), chat('c3', 'Gym')])
    await screen.findByRole('textbox', { name: 'Message' })
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })
    await waitFor(() => expect(chatRows()).toHaveLength(3))

    type('t')

    await waitFor(() => expect(chatRows()).toEqual(['Trip', 'Pasta']))
    expect(searches(rendered)).toEqual([])
  })

  it('asks core once typing pauses and lists a hit whose title lacks the word', async () => {
    const rendered = showChats([chat('c1', 'Trip')], [chat('c9', 'Weekend plans')])
    await screen.findByRole('textbox', { name: 'Message' })
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    type('zebra')
    act(() => vi.advanceTimersByTime(199))
    expect(searches(rendered)).toEqual([])
    act(() => vi.advanceTimersByTime(1))

    await vi.waitFor(() => expect(chatRows()).toEqual(['Weekend plans']))
    expect(searches(rendered)).toEqual(['zebra'])
    vi.useRealTimers()
  })

  async function openPalette(): Promise<void> {
    await screen.findByRole('textbox', { name: 'Message' })
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })
  }

  const chatsNumbered = (count: number): ChatItem[] =>
    Array.from({ length: count }, (_, i) => chat(`h${i + 1}`, `Hit ${i + 1}`))

  const options = (): HTMLElement[] => within(palette()).queryAllByRole('option')

  function scrollTo(scrollTop: number): void {
    const list = within(palette()).getByRole('listbox', { name: 'Commands' })
    for (const [name, value] of Object.entries({ scrollHeight: 2300, clientHeight: 360, scrollTop })) {
      Object.defineProperty(list, name, { configurable: true, value })
    }
    fireEvent.scroll(list)
  }

  it('lists all chats whose title contains one character, an archived one with its note', async () => {
    const chats = Array.from({ length: 12 }, (_, i) => chat(`c${i}`, `Trip ${i}`))
    showChats([...chats.slice(0, 11), { ...chats[11]!, archivedAt: 1 }, chat('g', 'Gym')])
    await openPalette()
    await waitFor(() => expect(chatRows()).toHaveLength(8))

    type('t')

    await waitFor(() =>
      expect(chatRows()).toEqual([...chats.slice(0, 11).map((item) => item.title), 'Trip 11Archived'])
    )
  })

  it('shows the matching text of a hit on a second line, the word marked', async () => {
    const snippet = [
      { text: 'the ', match: false },
      { text: 'zebra', match: true },
      { text: ' crossing', match: false }
    ]
    showChats([], [{ ...chat('c1', 'Roads'), snippet }, chat('c2', 'Zoo')])
    await openPalette()

    type('zebra')

    const found = await within(palette()).findByRole('option', { name: /^Roads/ })
    expect(within(found).getByText('zebra', { selector: 'mark' })).toBeInTheDocument()
    expect(within(found).getByTitle('the zebra crossing')).toHaveTextContent('the zebra crossing')
    expect(within(palette()).getByRole('option', { name: /^Zoo/ }).textContent).toBe('Zoo')
  })

  it('shows what a cached hit is now: its new title and Archived', async () => {
    showChats([{ ...chat('c1', 'New title'), archivedAt: 1 }], [chat('c1', 'Old title')])
    await openPalette()

    type('zebra')

    await waitFor(() => expect(chatRows()).toEqual(['New titleArchived']))
  })

  it('draws 50 chats and more once the list is scrolled near its end', async () => {
    showChats([], chatsNumbered(60))
    await openPalette()

    type('zq')
    await waitFor(() => expect(options()).toHaveLength(50))
    scrollTo(500)
    expect(options()).toHaveLength(50)
    scrollTo(1800)

    await waitFor(() => expect(options()).toHaveLength(60))
  })

  it('draws more when the arrows reach one of the last 10 drawn chats', async () => {
    showChats([], chatsNumbered(60))
    await openPalette()
    type('zq')
    await waitFor(() => expect(options()).toHaveLength(50))
    await waitFor(() => expect(search()).toHaveAttribute('aria-activedescendant', options()[0]!.id))

    for (let i = 0; i < 39; i++) fireEvent.keyDown(search(), { key: 'ArrowDown' })
    await waitFor(() => expect(search()).toHaveAttribute('aria-activedescendant', options()[39]!.id))
    expect(options()).toHaveLength(50)
    fireEvent.keyDown(search(), { key: 'ArrowDown' })

    await waitFor(() => expect(options()).toHaveLength(60))
    expect(search()).toHaveAttribute('aria-activedescendant', options()[40]!.id)
  })

  it('starts at 50 again for another text', async () => {
    const rendered = showChats([], chatsNumbered(120))
    await openPalette()
    type('zq')
    await waitFor(() => expect(options()).toHaveLength(50))
    scrollTo(1800)
    await waitFor(() => expect(options()).toHaveLength(100))

    type('zx')

    await waitFor(() => expect(searches(rendered)).toContain('zx'))
    await waitFor(() => expect(options()).toHaveLength(50))
  })

  it('puts the commands that match above the chats, so Enter runs one', async () => {
    const { store } = showChats([], [chat('c9', 'About themes')])
    await openPalette()

    type('theme')
    await waitFor(() => expect(chatRows()).toEqual(['About themes']))
    const groups = within(palette())
      .getAllByRole('group')
      .map((group) => document.getElementById(group.getAttribute('aria-labelledby') ?? '')?.textContent)
    expect(groups).toEqual(['Settings', 'Chats'])
    fireEvent.keyDown(search(), { key: 'Enter' })

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Command palette' })).not.toBeInTheDocument()
    )
    expect(routePath(selectRoute(store.getState()))).not.toContain('c9')
  })

  it('says No results only once core has answered with nothing', async () => {
    showChats([], [])
    await openPalette()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    type('zebra')
    expect(within(palette()).queryByText('No results')).not.toBeInTheDocument()
    act(() => vi.advanceTimersByTime(200))

    await vi.waitFor(() => expect(within(palette()).getByText('No results')).toBeInTheDocument())
    vi.useRealTimers()
  })

  it('says the chats couldn’t be loaded when the search fails and nothing else matches', async () => {
    const rendered = show()
    rendered.coreHttp.respond('GET', '/api/chats', (request) =>
      new URL(request.url).searchParams.has('q')
        ? { status: 500, body: { error: 'internal', message: 'broken' } }
        : { body: { seq: 1, chats: [] } }
    )
    await openPalette()

    type('zebra')

    expect(await within(palette()).findByText("Chats couldn't be loaded")).toBeInTheDocument()
    expect(within(palette()).queryByText('No results')).not.toBeInTheDocument()
  })

  it('opens the highlighted chat on Enter', async () => {
    const { store } = showChats([chat('c1', 'Trip'), chat('c2', 'Pasta')])
    await screen.findByRole('textbox', { name: 'Message' })
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })
    await waitFor(() => expect(chatRows()).toHaveLength(2))

    type('pas')
    await waitFor(() => expect(chatRows()).toEqual(['Pasta']))
    fireEvent.keyDown(search(), { key: 'Enter' })

    await waitFor(() => expect(routePath(selectRoute(store.getState()))).toBe('chat/c2'))
  })
})

describe('CommandPalette chat rows', () => {
  const emptyContext = {
    rev: 0,
    used: 0,
    size: 0,
    parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 },
    estimated: []
  }
  const stats = {
    promptTokens: 10,
    answerTokens: 2,
    exact: true,
    tokensPerSecond: 0,
    firstTokenMs: 0,
    durationMs: 0,
    contextSize: 4096,
    reasoningMs: 0
  }
  const input = (seq: number, text: string): TranscriptItem => ({
    kind: 'input',
    seq,
    runId: 'r1',
    time: 0,
    text
  })
  const answer = (seq: number, text: string): TranscriptItem => ({
    kind: 'answer',
    seq,
    runId: 'r1',
    time: 0,
    parts: [{ kind: 'text', text }],
    stats,
    partial: false
  })
  const twoTurns: Transcript = {
    seq: 4,
    items: [input(1, 'q0'), answer(2, 'a0'), input(3, 'q1'), answer(4, 'a1')],
    runs: [{ id: 'r1', chatId: 'c1', state: 'done', profile: 'chat', model: 'tiny', seq: 1, error: null }],
    activeRun: null,
    context: { ...emptyContext, used: 3000, size: 32768 }
  }
  const chatBody: ChatBody = {
    seq: 0,
    chat: {
      id: 'c1',
      title: 'Quantization formats',
      titleSource: 'auto',
      model: 'tiny',
      createdAt: 0,
      updatedAt: 0
    }
  }

  function showChat(saved: Parameters<typeof renderWithStore>[1]): ReturnType<typeof renderWithStore> {
    const rendered = renderWithStore(<Shell />, saved, { models: [model('tiny'), model('big')] })
    rendered.coreHttp.answer('/api/chats/c1', chatBody)
    rendered.coreHttp.answer('/api/chats/c1/messages', twoTurns)
    rendered.coreHttp.respond('PATCH', '/api/chats/c1', () => ({
      body: { seq: 1, chat: { ...chatBody.chat, model: 'big' } }
    }))
    return rendered
  }

  async function openPalette(): Promise<void> {
    await screen.findByRole('button', { name: /^Context: / })
    screen.getByRole('textbox', { name: 'Message' }).focus()
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })
  }
  const option = (name: RegExp): HTMLElement => within(palette()).getByRole('option', { name })

  it('Find in chat opens the find bar and Esc there returns to the message box', async () => {
    showChat({ lastRoute: 'chat/c1' })
    await openPalette()

    fireEvent.click(option(/^Find in chat/))

    const box = await screen.findByRole('textbox', { name: 'Find in chat' })
    await waitFor(() => expect(box).toHaveFocus())
    fireEvent.keyDown(box, { key: 'Escape' })
    await waitFor(() => expect(message()).toHaveFocus())
  })

  const find = (): HTMLElement => screen.getByRole('textbox', { name: 'Find in chat' })
  const hit = {
    ...chatBody.chat,
    activeRun: null,
    snippet: [
      { text: 'and ', match: false },
      { text: 'a1', match: true }
    ]
  }

  async function chooseHit(
    rendered: ReturnType<typeof renderWithStore>,
    found: ChatItem = hit
  ): Promise<void> {
    rendered.coreHttp.respond('GET', '/api/chats', (request) => ({
      body: { seq: 1, chats: new URL(request.url).searchParams.has('q') ? [found] : [] }
    }))
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })
    type('a1')
    await within(palette()).findByRole('option', { name: /^Quantization formats/ })
    fireEvent.keyDown(search(), { key: 'Enter' })
  }

  it.each([
    ['another chat is', 'chat'],
    ['it is already', 'chat/c1']
  ])('opens a hit with Find on its text while %s open', async (_name, lastRoute) => {
    // jsdom has none, and Find scrolls to its match.
    Element.prototype.scrollIntoView = vi.fn()
    onTestFinished(() => {
      // @ts-expect-error the stub is removed again.
      delete Element.prototype.scrollIntoView
    })
    const rendered = showChat({ lastRoute })
    await screen.findByRole('textbox', { name: 'Message' })
    if (lastRoute === 'chat/c1') await screen.findByRole('button', { name: /^Context: / })
    message().focus()

    await chooseHit(rendered)

    await waitFor(() => expect(routePath(selectRoute(rendered.store.getState()))).toBe('chat/c1'))
    await waitFor(() => expect(screen.getByRole('search', { name: 'Find in chat' })).toBeInTheDocument())
    await waitFor(() => expect(find()).toHaveFocus())
    expect(find()).toHaveValue('a1')
    expect(
      within(screen.getByRole('search', { name: 'Find in chat' })).getByRole('status')
    ).toHaveTextContent('1 of 1')

    fireEvent.keyDown(find(), { key: 'Escape' })
    await waitFor(() => expect(message()).toHaveFocus())
  })

  it('opens a hit without a snippet without a find bar', async () => {
    const rendered = showChat({ lastRoute: 'chat' })
    await screen.findByRole('textbox', { name: 'Message' })

    await chooseHit(rendered, { ...chatBody.chat, activeRun: null })

    await screen.findByRole('button', { name: /^Context: / })
    expect(screen.queryByRole('textbox', { name: 'Find in chat' })).not.toBeInTheDocument()
  })

  it('dims Compact now with its reason, and Enter leaves the palette open', async () => {
    showChat({ lastRoute: 'chat/c1' })
    await openPalette()

    type('compact')
    await waitFor(() => expect(optionNames()).toHaveLength(1))
    const row = option(/^Compact now/)
    expect(row).toHaveAttribute('aria-disabled', 'true')
    expect(row).toHaveAccessibleDescription('Nothing to summarise yet')
    fireEvent.keyDown(search(), { key: 'Enter' })

    expect(palette()).toBeInTheDocument()
  })

  it('lists the chat models with the open chat’s marked, and Enter on another switches to it', async () => {
    const { coreHttp } = showChat({ lastRoute: 'chat/c1' })
    await openPalette()

    const models = within(palette()).getByRole('group', { name: 'Models' })
    expect(
      within(models)
        .getAllByRole('option')
        .map((item) => item.textContent)
    ).toEqual(['tinyCurrent', 'big'])

    type('big')
    await waitFor(() => expect(optionNames()).toEqual(['big']))
    fireEvent.keyDown(search(), { key: 'Enter' })

    await waitFor(() =>
      expect(coreWrites(coreHttp).find((write) => write.method === 'PATCH')).toMatchObject({
        path: '/api/chats/c1',
        body: { model: 'big' }
      })
    )
  })

  it('picks the model of a new chat', async () => {
    showChat({ lastRoute: 'chat' })
    await screen.findByRole('button', { name: /^Model: tiny, / })
    screen.getByRole('textbox', { name: 'Message' }).focus()
    press('k')
    await screen.findByRole('dialog', { name: 'Command palette' })

    fireEvent.click(option(/^big/))

    expect(await screen.findByRole('button', { name: /^Model: big, / })).toBeInTheDocument()
  })
})

describe('CommandPalette and projects', () => {
  const projects = [{ id: 'p1', name: 'Taxes 2026', instructions: '', createdAt: 1 }]
  const chat = (id: string, title: string, overrides: Partial<ChatItem> = {}): ChatItem => ({
    id,
    title,
    titleSource: 'auto',
    model: 'tiny',
    createdAt: 0,
    updatedAt: 1,
    activeRun: null,
    ...overrides
  })
  const records = chat('c1', 'Which records', { projectId: 'p1' })
  const deduction = chat('c2', 'Standard deduction', { projectId: 'p1', archivedAt: 5 })
  const trip = chat('c3', 'Trip to Cluj')
  const old = chat('c4', 'Old trip', { archivedAt: 5 })

  async function open(all: ChatItem[], hits: ChatItem[]): Promise<void> {
    const { coreHttp } = show()
    coreHttp.answer('/api/projects', { seq: 1, projects })
    coreHttp.respond('GET', '/api/chats', (call) => ({
      body: { seq: 1, chats: new URL(call.url).searchParams.has('q') ? hits : all }
    }))
    await openFromComposer()
  }
  const chatOptions = (): string[] =>
    within(within(palette()).getByRole('group', { name: 'Chats' }))
      .getAllByRole('option')
      .map((option) => option.textContent ?? '')

  it("notes the project's name, with Archived for an archived hit", async () => {
    await open([records, deduction, trip, old], [records, deduction, trip, old])

    type('re')

    await waitFor(() =>
      expect(chatOptions()).toEqual([
        'Which recordsTaxes 2026',
        'Standard deductionTaxes 2026 · Archived',
        'Trip to Cluj',
        'Old tripArchived'
      ])
    )
  })

  it("has a chat's label and note whole in titles, the option's name as before", async () => {
    await open([records], [records])

    type('re')

    const found = await within(palette()).findByRole('option', { name: 'Which recordsTaxes 2026' })
    expect(within(found).getByTitle('Which records')).toHaveTextContent('Which records')
    expect(within(found).getByTitle('Taxes 2026')).toHaveTextContent('Taxes 2026')
  })

  it("adds the chats of a project whose name matches, after core's hits, none twice", async () => {
    await open([records, deduction, trip], [trip, deduction])

    type('taxes')

    await waitFor(() =>
      expect(chatOptions()).toEqual([
        'Trip to Cluj',
        'Standard deductionTaxes 2026 · Archived',
        'Which recordsTaxes 2026'
      ])
    )
  })

  it('lists every chat of a matching project', async () => {
    const many = Array.from({ length: 12 }, (_, i) => chat(`m${i}`, `Chat ${i}`, { projectId: 'p1' }))
    await open(many, [trip])

    type('taxes')

    await waitFor(() => expect(chatOptions()[0]).toBe('Trip to Cluj'))
    expect(chatOptions()).toHaveLength(13)
  })
})
