import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coreApi } from '@app/core/coreApi'
import type { ChatItem, Event, ProjectItem, Transcript } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { routePath } from '@app/store/route'
import { sidebarCurrent } from '@app/ui/sidebarStyles'
import { Shell } from '@app/shell/Shell'
import { selectRoute } from '@app/store/uiSlice'
import { coreWrites } from '../../../fakeCoreHttp'
import type { OptionalMember } from '../../../fakePlatform'
import { renderWithStore } from '../../../renderWithStore'
import { showHint } from '../../../showHint'

const chat = (id: string, title: string, overrides: Partial<ChatItem> = {}): ChatItem => ({
  id,
  title,
  titleSource: 'auto',
  model: 'tiny',
  createdAt: 0,
  updatedAt: 0,
  activeRun: null,
  ...overrides
})

const tiny: ModelInfo = {
  id: 'tiny',
  state: 'stopped',
  busy: false,
  sizeBytes: 1024 ** 3,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: 'tiny',
  quant: null,
  tags: [],
  memory: null
}

const transcript: Transcript = {
  seq: 0,
  items: [],
  runs: [],
  activeRun: null,
  context: {
    rev: 0,
    used: 0,
    size: 0,
    parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 },
    estimated: []
  }
}

const event = (type: string, seq: number, data: object, stream = 'run:r1'): Event =>
  ({ type, stream, seq, v: 1, time: 0, data }) as Event

function show(
  chats: ChatItem[],
  saved: { lastRoute?: string } = {},
  omit: readonly OptionalMember[] = [],
  storage: Record<string, string> = {}
): ReturnType<typeof renderWithStore> {
  // A chat model, so the Chat tab shows the chat rather than the welcome card.
  const rendered = renderWithStore(<Shell />, saved, { models: [tiny], omit, storage })
  rendered.coreHttp.answer('/api/chats', { seq: 1, chats })
  for (const item of chats) {
    rendered.coreHttp.answer(`/api/chats/${item.id}`, { seq: 1, chat: item })
    rendered.coreHttp.answer(`/api/chats/${item.id}/messages`, transcript)
  }
  return rendered
}

const sidebarNav = (): HTMLElement => screen.getByRole('navigation', { name: 'Chats' })
const chatList = (): HTMLElement => screen.getByRole('list', { name: 'Chats' })
const newChatInChats = (): HTMLElement => within(sidebarNav()).getByRole('button', { name: 'New chat' })
const rowNames = (): string[] =>
  within(chatList())
    .getAllByRole('button', { name: (_, element) => element.hasAttribute('title') })
    .map((row) => row.getAttribute('title') ?? '')
const row = (title: string): HTMLElement =>
  within(chatList()).getByRole('button', { name: new RegExp(`^${title}`) })

/** Opens the chat, which shows its … button. */
const opened = async (title: string): Promise<HTMLElement> => {
  fireEvent.click(await screen.findByTitle(title))
  return screen.findByRole('button', { name: `Actions for ${title}` })
}

async function push(rendered: ReturnType<typeof renderWithStore>, ...events: Event[]): Promise<void> {
  await waitFor(() => expect(rendered.coreHttp.openStreams()).toBeGreaterThan(0))
  act(() => events.forEach((data) => rendered.coreHttp.push({ data })))
}

describe('ChatList', () => {
  it('lists a branch under its source, and as a top-level row once the source is deleted', async () => {
    const rendered = show([
      chat('c2', 'Trip (branch)', { branchedFrom: { chatId: 'c1', title: 'Trip' } }),
      chat('c1', 'Trip')
    ])
    await screen.findByRole('list', { name: 'Chats' })

    expect(rowNames()).toEqual(['Trip', 'Trip (branch)'])
    const branches = screen.getByRole('list', { name: 'Branches of Trip' })
    expect(within(branches).getByTitle('Trip (branch)')).toBeInTheDocument()

    await push(rendered, event('chat.deleted', 2, { chatId: 'c1' }, 'chat:c1'))

    await waitFor(() => expect(rowNames()).toEqual(['Trip (branch)']))
    expect(screen.queryByRole('list', { name: /^Branches of/ })).not.toBeInTheDocument()
  })

  describe('branch tree', () => {
    const from = (id: string): Partial<ChatItem> => ({ branchedFrom: { chatId: id, title: id } })
    const chain = (n: number): ChatItem[] =>
      Array.from({ length: n }, (_, i) =>
        chat(`c${n - i}`, `Level ${n - i}`, i === n - 1 ? {} : from(`c${n - i - 1}`))
      )
    const toggle = (title: string): HTMLElement =>
      screen.getByRole('button', { name: `Branches of ${title}` })
    const stored = (rendered: ReturnType<typeof renderWithStore>): unknown =>
      rendered.platform.storage.set.mock.calls.at(-1)?.[1]

    it('nests each branch in its own parent list', async () => {
      show(chain(3))
      await screen.findByRole('list', { name: 'Chats' })

      expect(rowNames()).toEqual(['Level 1', 'Level 2', 'Level 3'])
      const first = screen.getByRole('list', { name: 'Branches of Level 1' })
      expect(within(first).getByTitle('Level 2')).toBeInTheDocument()
      const second = within(first).getByRole('list', { name: 'Branches of Level 2' })
      expect(within(second).getByTitle('Level 3')).toBeInTheDocument()
      expect(
        within(screen.getByRole('list', { name: 'Branches of Level 2' })).queryByTitle('Level 1')
      ).toBeNull()
    })

    it('collapses and expands a chat branches from its chevron, remembers it, and leaves the route alone', async () => {
      const rendered = show(chain(2), { lastRoute: 'chat/c1' })
      await screen.findByRole('list', { name: 'Chats' })
      const route = (): string => routePath(selectRoute(rendered.store.getState()))

      fireEvent.click(toggle('Level 1'))
      expect(rowNames()).toEqual(['Level 1'])
      expect(toggle('Level 1')).toHaveAttribute('aria-expanded', 'false')
      expect(stored(rendered)).toBe('["c1"]')
      expect(route()).toBe('chat/c1')

      fireEvent.click(toggle('Level 1'))
      expect(rowNames()).toEqual(['Level 1', 'Level 2'])
      expect(toggle('Level 1')).toHaveAttribute('aria-expanded', 'true')
      expect(stored(rendered)).toBeNull()
      expect(route()).toBe('chat/c1')
    })

    it('applies a stored collapsed id on first render', async () => {
      show(chain(2), {}, [], { 'chat.branches.collapsed': '["c1"]' })
      await screen.findByRole('list', { name: 'Chats' })

      expect(rowNames()).toEqual(['Level 1'])
      expect(toggle('Level 1')).toHaveAttribute('aria-expanded', 'false')
    })

    it('still shows the open branch under a collapsed source', async () => {
      show([...chain(2), chat('c9', 'Other branch', from('c1'))], { lastRoute: 'chat/c2' }, [], {
        'chat.branches.collapsed': '["c1"]'
      })
      await screen.findByRole('list', { name: 'Chats' })

      expect(rowNames()).toEqual(['Level 1', 'Level 2'])
    })

    it('stands the chevron behind the title, and only the title opens the chat', async () => {
      const rendered = show(chain(2), { lastRoute: 'chat/c2' })
      await screen.findByRole('list', { name: 'Chats' })
      const route = (): string => routePath(selectRoute(rendered.store.getState()))
      const title = row('Level 1')
      const chevron = toggle('Level 1')

      expect(title.compareDocumentPosition(chevron)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(chevron.parentElement!.closest('button')).toBeNull()

      fireEvent.click(chevron)
      expect(route()).toBe('chat/c2')
      fireEvent.click(title)
      expect(route()).toBe('chat/c1')
    })

    it('indents only branches, down to the third level', async () => {
      show(chain(5))
      await screen.findByRole('list', { name: 'Chats' })

      // The row is the box around the title's button.
      const padding = (title: string): string => row(title).parentElement!.style.paddingLeft
      expect(padding('Level 1')).toBe('10px')
      expect(padding('Level 2')).not.toBe(padding('Level 1'))
      expect(padding('Level 3')).not.toBe(padding('Level 2'))
      expect(padding('Level 4')).not.toBe(padding('Level 3'))
      expect(padding('Level 5')).toBe(padding('Level 4'))
    })
  })

  it('lists the chats newest first under Chats', async () => {
    show([chat('c2', 'Rust lifetimes, again'), chat('c1', 'Trip to Cluj')])

    await screen.findByRole('list', { name: 'Chats' })
    expect(screen.getByRole('heading', { level: 2, name: 'Chats' })).toBeInTheDocument()
    expect(rowNames()).toEqual(['Rust lifetimes, again', 'Trip to Cluj'])
  })

  it('says so when there are no chats', async () => {
    show([])

    expect(await screen.findByText('No chats yet')).toBeInTheDocument()
  })

  it('opens a chat from its row and marks it current', async () => {
    const { store } = show([chat('c2', 'Rust lifetimes, again'), chat('c1', 'Trip to Cluj')])
    await screen.findByRole('list', { name: 'Chats' })

    fireEvent.click(row('Rust lifetimes, again'))

    expect(routePath(selectRoute(store.getState()))).toBe('chat/c2')
    expect(row('Rust lifetimes, again')).toHaveAttribute('aria-current', 'page')
    expect(row('Trip to Cluj')).not.toHaveAttribute('aria-current')
    const box = (title: string): HTMLElement => row(title).parentElement!
    sidebarCurrent.split(' ').forEach((name) => expect(box('Rust lifetimes, again')).toHaveClass(name))
    expect(box('Trip to Cluj')).not.toHaveClass('bg-sidebar-accent')
    expect(box('Trip to Cluj')).not.toHaveClass('font-medium')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Rust lifetimes, again' })
    ).toBeInTheDocument()
  })

  it('opens a new chat from the +', async () => {
    const { store } = show([chat('c1', 'Trip to Cluj')], { lastRoute: 'chat/c1' })
    await screen.findByRole('list', { name: 'Chats' })

    fireEvent.click(newChatInChats())

    expect(routePath(selectRoute(store.getState()))).toBe('chat')
    expect(screen.getByPlaceholderText('Ask anything…')).toBeInTheDocument()
  })

  it('hints New chat without a native title', async () => {
    show([chat('c1', 'Trip to Cluj')], { lastRoute: 'chat/c1' })
    await screen.findByRole('list', { name: 'Chats' })
    const create = newChatInChats()

    expect(create).not.toHaveAttribute('title')
    expect(await showHint(create)).toHaveTextContent('New chat')
  })

  it('says which chat is answering and which was cut off', async () => {
    show([
      chat('c2', 'Rust lifetimes, again', { activeRun: { id: 'r2', state: 'running' } }),
      chat('c1', 'Trip to Cluj', { activeRun: { id: 'r1', state: 'interrupted' } })
    ])
    await screen.findByRole('list', { name: 'Chats' })

    expect(row('Rust lifetimes, again')).toHaveAccessibleName('Rust lifetimes, again answering')
    expect(row('Trip to Cluj')).toHaveAccessibleName('Trip to Cluj cut off')
  })

  it('renames the row and the header on chat.titled, but never an auto title over a user one', async () => {
    const rendered = show([chat('c1', 'Hello')], { lastRoute: 'chat/c1' })
    await screen.findByRole('heading', { level: 1, name: 'Hello' })
    await screen.findByRole('list', { name: 'Chats' })

    await push(rendered, event('chat.titled', 2, { title: 'Trip to Cluj', source: 'user' }, 'chat:c1'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Trip to Cluj' })).toBeInTheDocument()
    expect(rowNames()).toEqual(['Trip to Cluj'])

    await push(
      rendered,
      event('chat.titled', 3, { title: 'Cluj trip plans', source: 'auto' }, 'chat:c1'),
      event('run.queued', 4, { chatId: 'c1', model: 'tiny', origin: 'user', profile: 'chat', requestId: 'q' })
    )
    // The run.queued after it has landed, so the auto title has been seen.
    await waitFor(() => expect(row('Trip to Cluj')).toHaveAccessibleName('Trip to Cluj answering'))
    expect(screen.getByRole('heading', { level: 1, name: 'Trip to Cluj' })).toBeInTheDocument()
    expect(rowNames()).toEqual(['Trip to Cluj'])
  })
})

const projectOf = (id: string, name: string): ProjectItem => ({ id, name, instructions: '', createdAt: 1 })

/** The app with these projects beside the chats. */
function showWith(
  chats: ChatItem[],
  projects: ProjectItem[],
  saved: { lastRoute?: string } = {},
  storage: Record<string, string> = {}
): ReturnType<typeof renderWithStore> {
  const rendered = show(chats, saved, [], storage)
  rendered.coreHttp.answer('/api/projects', { seq: 1, projects })
  return rendered
}

describe('long groups', () => {
  const many = (count: number, projectId?: string): ChatItem[] =>
    Array.from({ length: count }, (_, i) =>
      chat(`c${i + 1}`, `Chat ${i + 1}`, projectId === undefined ? {} : { projectId })
    )
  const list = (name: string): HTMLElement => screen.getByRole('list', { name })
  const titles = (name: string): string[] =>
    within(list(name))
      .getAllByTitle(/^Chat \d+$/)
      .map((element) => element.title)
  const numbered = (from: number, to: number): string[] =>
    Array.from({ length: to - from + 1 }, (_, i) => `Chat ${from + i}`)
  const more = (name = 'Taxes'): HTMLElement | null =>
    within(list(name)).queryByRole('button', { name: `Show more chats of ${name}` })
  const fewer = (): HTMLElement | null => within(list('Taxes')).queryByRole('button', { name: 'Show fewer' })
  const press = (button: HTMLElement): void => {
    button.focus()
    fireEvent.click(button)
  }
  const focused = (): string | null => document.activeElement!.getAttribute('title')

  async function inProject(count: number, lastRoute?: string): Promise<void> {
    showWith(many(count, 'p1'), [projectOf('p1', 'Taxes')], lastRoute ? { lastRoute } : {})
    await screen.findByRole('list', { name: 'Taxes' })
  }

  it('shows 5 of 7 chats, all after Show more, and 5 again after Show fewer', async () => {
    await inProject(7)
    expect(titles('Taxes')).toEqual(numbered(1, 5))
    expect(more()).toHaveTextContent(/^Show more$/)

    press(more()!)

    expect(titles('Taxes')).toEqual(numbered(1, 7))
    expect(focused()).toBe('Chat 6')
    expect(more()).toBeNull()

    press(fewer()!)

    expect(titles('Taxes')).toEqual(numbered(1, 5))
    expect(more()).toHaveFocus()
    expect(fewer()).toBeNull()
  })

  it('shows 15 chats at first without projects', async () => {
    show(many(16))
    await screen.findByRole('list', { name: 'Chats' })

    expect(titles('Chats')).toEqual(numbered(1, 15))
    expect(more('Chats')).not.toBeNull()
  })

  it('draws 10 more at each press', async () => {
    await inProject(26)
    expect(titles('Taxes')).toEqual(numbered(1, 5))

    press(more()!)
    expect(titles('Taxes')).toEqual(numbered(1, 15))
    expect(focused()).toBe('Chat 6')

    press(more()!)
    expect(titles('Taxes')).toEqual(numbered(1, 25))
    expect(focused()).toBe('Chat 16')

    press(more()!)
    expect(titles('Taxes')).toEqual(numbered(1, 26))
    expect(focused()).toBe('Chat 26')
    expect(more()).toBeNull()
  })

  it('starts at the first number again after a fold', async () => {
    await inProject(26)
    press(more()!)

    // A click gives a button the focus, which jsdom's click leaves out.
    const name = within(sidebarNav()).getByRole('button', { name: 'Taxes' })
    name.focus()
    fireEvent.click(name)
    fireEvent.click(name)

    expect(titles('Taxes')).toEqual(numbered(1, 5))
  })

  it('draws the open chat beyond the limit, and Show more focuses a row that is new', async () => {
    await inProject(9, 'chat/c9')
    expect(titles('Taxes')).toEqual([...numbered(1, 5), 'Chat 9'])

    press(more()!)

    expect(titles('Taxes')).toEqual(numbered(1, 9))
    expect(focused()).toBe('Chat 6')
  })

  it.each([
    [5, 'Chat 6'],
    [15, 'Chat 14']
  ])('gives the focus of deleted chat number %i to %s', async (number, heir) => {
    const rendered = show(many(20))
    rendered.coreHttp.respond('DELETE', `/api/chats/c${number}`, () => ({ status: 204 }))
    await screen.findByRole('list', { name: 'Chats' })
    const deleted = within(chatList()).getByTitle(`Chat ${number}`)
    deleted.focus()
    fireEvent.contextMenu(deleted)
    fireEvent.click(within(await screen.findByRole('menu')).getByText('Delete'))
    const dialog = await screen.findByRole('dialog', { name: 'Delete chat' })
    fireEvent.click(within(dialog).getByText('Delete', { selector: 'button' }))
    await waitFor(() => expect(screen.queryByText('Delete chat')).toBeNull())

    await push(rendered, event('chat.deleted', 2, { chatId: `c${number}` }, `chat:c${number}`))

    await waitFor(() => expect(focused()).toBe(heir))
  })
})

describe('groups', () => {
  const day = 24 * 3_600_000
  const now = Date.now()
  const taxes = projectOf('p1', 'Taxes')
  const aged = [
    chat('c3', 'Fresh chat', { updatedAt: now }),
    chat('c2', 'Mid week', { updatedAt: now - 3 * day }),
    chat('c1', 'Ancient', { updatedAt: now - 30 * day })
  ]
  const headings = (): string[] =>
    within(sidebarNav())
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent)
  const header = (name: string): HTMLElement => within(sidebarNav()).getByRole('button', { name })
  const lastFolds = (rendered: ReturnType<typeof renderWithStore>): unknown =>
    rendered.platform.storage.set.mock.calls.findLast(([key]) => key === 'chat.groups.folded')?.[1]
  const settledNav = (): Promise<unknown> =>
    waitFor(() => expect(within(sidebarNav()).queryAllByRole('heading')).not.toHaveLength(0))

  it('lists Pinned, the projects, Chats and Archived in that order', async () => {
    showWith(
      [
        chat('c1', 'Put away', { archivedAt: 1 }),
        chat('c2', 'Loose'),
        chat('c3', 'Taxed', { projectId: 'p1' }),
        chat('c4', 'Kept', { pinnedAt: 1 })
      ],
      [taxes]
    )
    await screen.findByRole('list', { name: 'Pinned' })

    expect(headings()).toEqual(['Pinned', 'Taxes', 'Chats', 'Archived'])
  })

  it('leaves Chats out when every chat has a project', async () => {
    showWith([chat('c1', 'Taxed', { projectId: 'p1' })], [taxes])
    await screen.findByRole('list', { name: 'Taxes' })

    expect(headings()).toEqual(['Taxes'])
    expect(screen.queryByText('No chats yet')).not.toBeInTheDocument()
  })

  it.each<[string, ChatItem[]]>([
    ['nothing', []],
    ['only a pinned chat', [chat('c1', 'Kept', { pinnedAt: 1 })]]
  ])('says No chats yet under Chats with %s', async (_, chats) => {
    show(chats)

    expect(await screen.findByText('No chats yet')).toBeInTheDocument()
    expect(within(sidebarNav()).queryByRole('button', { name: /^Try again/ })).not.toBeInTheDocument()
    expect(headings()).toContain('Chats')
    expect(screen.queryByRole('list', { name: 'Chats' })).not.toBeInTheDocument()
  })

  it('folds a group, hiding its rows, and remembers it', async () => {
    const rendered = show(aged)
    await screen.findByRole('list', { name: 'Chats' })

    fireEvent.click(header('Chats'))
    expect(header('Chats')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('list', { name: 'Chats' })).not.toBeInTheDocument()
    expect(lastFolds(rendered)).toBe('["chats"]')

    fireEvent.click(header('Chats'))
    expect(header('Chats')).toHaveAttribute('aria-expanded', 'true')
    expect(lastFolds(rendered)).toBeNull()
  })

  it('keeps only the open chat of a folded group', async () => {
    show(aged, { lastRoute: 'chat/c2' })
    await screen.findByRole('list', { name: 'Chats' })

    fireEvent.click(header('Chats'))

    expect(rowNames()).toEqual(['Mid week'])
  })

  it('shows a folded group only the source and the open branch', async () => {
    const branch = (id: string, title: string, days: number): ChatItem =>
      chat(id, title, { updatedAt: now - days * day, branchedFrom: { chatId: 'c1', title: 'Plan' } })
    show(
      [
        branch('c4', 'Plan (branch 2)', 2),
        branch('c3', 'Plan (branch)', 3),
        chat('c2', 'Other', { updatedAt: now - 4 * day }),
        chat('c1', 'Plan', { updatedAt: now - 5 * day })
      ],
      { lastRoute: 'chat/c3' }
    )
    await screen.findByRole('list', { name: 'Chats' })

    fireEvent.click(header('Chats'))

    expect(rowNames()).toEqual(['Plan', 'Plan (branch)'])
  })

  it('says on a folded heading that a hidden chat is answering, until it is unfolded or done', async () => {
    const rendered = show([chat('c1', 'Busy', { activeRun: { id: 'r1', state: 'running' } })])
    await screen.findByRole('list', { name: 'Chats' })

    fireEvent.click(header('Chats'))
    expect(header('Chats answering')).toBeInTheDocument()

    fireEvent.click(header('Chats answering'))
    expect(header('Chats')).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(header('Chats'))
    await push(rendered, event('run.finished', 2, { chatId: 'c1', state: 'done' }))

    await waitFor(() => expect(header('Chats')).toBeInTheDocument())
  })

  it.each([
    ['["chats"]', [], 'false'],
    ['not json', ['Fresh chat', 'Mid week', 'Ancient'], 'true']
  ])('starts from the stored folds %s', async (stored, names, expanded) => {
    show(aged, {}, [], { 'chat.groups.folded': stored })
    await settledNav()

    expect(header('Chats')).toHaveAttribute('aria-expanded', expanded)
    expect(
      within(sidebarNav())
        .queryAllByTitle(/chat|week|Ancient/)
        .map((row) => row.title)
    ).toEqual(names)
  })

  const stored = {
    'chat.groups.folded': '["today","pinned","gone"]',
    'chat.projects.open': '["p1"]'
  }
  const kept = [chat('c1', 'Kept', { pinnedAt: 1 }), chat('c2', 'Loose')]

  it('drops the folds of date groups and of projects that are gone at the next write', async () => {
    const rendered = showWith(kept, [taxes], {}, stored)
    await screen.findByRole('list', { name: 'Chats' })
    expect(header('Pinned')).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(header('Chats'))

    expect(lastFolds(rendered)).toBe('["pinned","chats"]')
    expect(rendered.platform.storage.set).toHaveBeenCalledWith('chat.projects.open', null)
  })

  it('keeps the folds it does not know while the projects could not be loaded', async () => {
    const rendered = show(kept, {}, [], stored)
    rendered.coreHttp.answer('/api/projects', { error: 'internal', message: 'disk full' }, { status: 500 })
    await screen.findByRole('list', { name: 'Chats' })

    fireEvent.click(header('Chats'))

    expect(lastFolds(rendered)).toBe('["pinned","gone","chats"]')
  })

  it.each(['/api/chats', '/api/projects'])('draws nothing while %s loads', async (held) => {
    const rendered = showWith([chat('c1', 'Loose')], [taxes])
    let release = (): void => {}
    const opened = new Promise<void>((resolve) => {
      release = resolve
    })
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url).pathname === held) await opened
      return original(input, init)
    }
    const other =
      held === '/api/chats' ? coreApi.endpoints.listProjects.select() : coreApi.endpoints.listChats.select({})
    await waitFor(() => expect(other(rendered.store.getState()).status).toBe('fulfilled'))

    expect(sidebarNav()).toHaveTextContent('')
    expect(within(sidebarNav()).queryByRole('button')).not.toBeInTheDocument()

    act(() => release())
    await settledNav()
  })

  it.each([
    ['the chats', true, false],
    ['the projects', false, true],
    ['both lists', true, true]
  ])('says so when %s could not be loaded', async (_, noChats, noProjects) => {
    const rendered = showWith([chat('c1', 'Taxed', { projectId: 'p1' })], [taxes])
    const failure = { error: 'internal', message: 'disk full' }
    if (noChats) rendered.coreHttp.answer('/api/chats', failure, { status: 500 })
    if (noProjects) rendered.coreHttp.answer('/api/projects', failure, { status: 500 })
    await settledNav()

    expect(screen.queryByText("Chats couldn't be loaded") !== null).toBe(noChats)
    expect(screen.queryByText("Projects couldn't be loaded") !== null).toBe(noProjects)
    expect(headings()).toEqual(noProjects ? ['Chats'] : noChats ? ['Taxes', 'Chats'] : ['Taxes'])
    if (noChats) {
      expect(newChatInChats()).toBeInTheDocument()
      expect(within(sidebarNav()).queryByRole('button', { expanded: true })).not.toBeInTheDocument()
    }
    if (noProjects && !noChats) {
      expect(within(chatList()).getByTitle('Taxed')).toBeInTheDocument()
    }
  })

  it.each([
    ['the chats', 'chats', false],
    ['the projects', 'projects', false],
    ['the chats, with the projects failed too', 'chats', true],
    ['the projects, with the chats failed too', 'projects', true]
  ] as const)('asks again on Try again: %s', async (_, list, both) => {
    const rendered = showWith([chat('c1', 'Taxed', { projectId: 'p1' })], [taxes])
    const path = `/api/${list}`
    const other = list === 'chats' ? 'projects' : 'chats'
    const down = { error: 'internal', message: 'disk full' }
    const good =
      list === 'chats'
        ? { seq: 1, chats: [chat('c1', 'Taxed', { projectId: 'p1' })] }
        : { seq: 1, projects: [taxes] }
    rendered.coreHttp.answer(path, down, { status: 500 })
    if (both) rendered.coreHttp.answer(`/api/${other}`, down, { status: 500 })
    await settledNav()
    const sentence = list === 'chats' ? "Chats couldn't be loaded" : "Projects couldn't be loaded"
    const otherList = (): HTMLElement => {
      if (both)
        return screen.getByText(
          other === 'chats' ? "Chats couldn't be loaded" : "Projects couldn't be loaded"
        )
      return other === 'chats'
        ? within(chatList()).getByTitle('Taxed')
        : within(sidebarNav()).getByRole('heading', { name: 'Taxes' })
    }
    const retry = within(sidebarNav()).getByRole('button', { name: `Try again: ${list}` })

    let asked = false
    let release = (): void => {}
    const opened = new Promise<void>((resolve) => {
      release = resolve
    })
    const reach = globalThis.fetch
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url).pathname === path) {
        asked = true
        await opened
      }
      return reach(input, init)
    })
    retry.focus()
    fireEvent.click(retry)
    await waitFor(() => expect(asked).toBe(true))

    expect(retry).toHaveFocus()
    expect(screen.getByText(sentence)).toBeInTheDocument()
    expect(otherList()).toBeInTheDocument()

    const requests = (): number =>
      rendered.coreHttp.requests.filter(({ url }) => new URL(url).pathname === path).length
    const before = requests()
    await act(async () => release())
    const query = (): { isError: boolean } =>
      list === 'chats'
        ? coreApi.endpoints.listChats.select({})(rendered.store.getState())
        : coreApi.endpoints.listProjects.select()(rendered.store.getState())
    await waitFor(() => expect(query().isError).toBe(true))

    expect(requests()).toBe(before + 1)
    expect(screen.getByText(sentence)).toBeInTheDocument()
    expect(retry).toHaveFocus()

    rendered.coreHttp.answer(path, good)
    fireEvent.click(retry)

    await waitFor(() => expect(screen.queryByText(sentence)).not.toBeInTheDocument())
    if (list === 'projects')
      expect(within(sidebarNav()).getByRole('heading', { name: 'Taxes' })).toBeInTheDocument()
    else if (!both) expect(within(sidebarNav()).getByTitle('Taxed')).toBeInTheDocument()
  })

  it('keeps what is drawn when a later load fails', async () => {
    const rendered = show([chat('c1', 'Loose')])
    await screen.findByRole('list', { name: 'Chats' })
    rendered.coreHttp.answer('/api/chats', { error: 'internal', message: 'disk full' }, { status: 500 })
    const requests = (): number =>
      rendered.coreHttp.requests.filter(({ url }) => new URL(url).pathname === '/api/chats').length
    const before = requests()

    await push(
      rendered,
      event('run.queued', 2, { chatId: 'c9', model: 'tiny', origin: 'user', profile: 'chat', requestId: 'q' })
    )
    await waitFor(() => expect(requests()).toBeGreaterThan(before))
    await waitFor(() =>
      expect(coreApi.endpoints.listChats.select({})(rendered.store.getState()).isError).toBe(true)
    )

    expect(rowNames()).toEqual(['Loose'])
    expect(screen.queryByText("Chats couldn't be loaded")).not.toBeInTheDocument()
  })

  it('has the same items behind … and on a right click of the heading', async () => {
    showWith([], [taxes])
    const items = async (): Promise<(string | null)[]> =>
      within(await screen.findByRole('menu'))
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    const expected = ['Project settings', 'Rename', 'Delete']

    fireEvent.click(await screen.findByRole('button', { name: 'Actions for Taxes' }))
    expect(await items()).toEqual(expected)
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    fireEvent.contextMenu(within(sidebarNav()).getByText('Taxes'))
    expect(await items()).toEqual(expected)
  })

  it('has the name, + and … of a heading in the tab order', async () => {
    showWith([chat('c1', 'Taxed', { projectId: 'p1' })], [taxes])
    await screen.findByRole('list', { name: 'Taxes' })
    const [name, add, actions] = ['Taxes', 'New chat in Taxes', 'Actions for Taxes'].map(header)

    expect(name.compareDocumentPosition(add)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(add.compareDocumentPosition(actions)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    for (const button of [name, add, actions]) expect(button).not.toHaveAttribute('tabindex', '-1')
  })

  it('has the name, + and … of Chats in the tab order', async () => {
    showWith([chat('c1', 'Loose')], [])
    await screen.findByRole('list', { name: 'Chats' })
    const [name, add, actions] = ['Chats', 'New chat', 'Actions for Chats'].map(header)

    expect(name.compareDocumentPosition(add)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(add.compareDocumentPosition(actions)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    for (const button of [name, add, actions]) expect(button).not.toHaveAttribute('tabindex', '-1')
  })

  describe('Archived', () => {
    const away = chat('c9', 'Put away', { updatedAt: now, archivedAt: now })
    const foldKeys = (rendered: ReturnType<typeof renderWithStore>): unknown[] =>
      rendered.platform.storage.set.mock.calls.filter(([key]) => String(key).startsWith('chat.groups.'))
    const names = (): string[] =>
      within(sidebarNav())
        .queryAllByTitle(/Put away|Also away/)
        .map((row) => row.title)

    it.each<[string, Record<string, string>]>([
      ['"chats" folded stored', { 'chat.groups.folded': '["chats"]' }],
      ['nothing stored', {}],
      ['an "archived" among the folds', { 'chat.groups.folded': '["archived"]' }]
    ])('starts folded with %s', async (_, storage) => {
      show([...aged, away], {}, [], storage)
      await settledNav()

      expect(header('Archived')).toHaveAttribute('aria-expanded', 'false')
      expect(names()).toEqual([])
    })

    it('remembers being opened and folded in its own key', async () => {
      const rendered = show([...aged, away])
      await settledNav()

      fireEvent.click(header('Archived'))
      expect(header('Archived')).toHaveAttribute('aria-expanded', 'true')
      expect(names()).toEqual(['Put away'])
      expect(foldKeys(rendered)).toEqual([['chat.groups.archivedOpen', 'true']])

      fireEvent.click(header('Archived'))
      expect(header('Archived')).toHaveAttribute('aria-expanded', 'false')
      expect(foldKeys(rendered)).toEqual([
        ['chat.groups.archivedOpen', 'true'],
        ['chat.groups.archivedOpen', null]
      ])
    })

    it('starts open when stored so', async () => {
      show([...aged, away], {}, [], { 'chat.groups.archivedOpen': 'true' })
      await settledNav()

      expect(header('Archived')).toHaveAttribute('aria-expanded', 'true')
      expect(names()).toEqual(['Put away'])
    })

    it('shows the open chat under the folded header', async () => {
      const other = chat('c8', 'Also away', { archivedAt: now })
      show([...aged, away, other], { lastRoute: 'chat/c9' })
      await settledNav()

      expect(header('Archived')).toHaveAttribute('aria-expanded', 'false')
      expect(names()).toEqual(['Put away'])
    })

    it('stands under an empty Chats when every chat is archived', async () => {
      show([away])
      await settledNav()

      expect(headings()).toEqual(['Chats', 'Archived'])
      expect(screen.getByText('No chats yet')).toBeInTheDocument()
    })
  })
})

describe('a row in use', () => {
  const six = Array.from({ length: 6 }, (_, i) =>
    chat(`c${i + 1}`, `Chat ${i + 1}`, { projectId: 'p1', updatedAt: 100 - i })
  )
  // Hidden too: a modal dialog takes the page out of the accessibility tree.
  const list = (): HTMLElement => screen.getByRole('list', { name: 'Taxes', hidden: true })
  const titles = (): string[] =>
    within(list())
      .getAllByTitle(/^(Chat \d|Renamed)$/)
      .map((element) => element.title)

  async function onTheFifth(): Promise<ReturnType<typeof renderWithStore>> {
    const rendered = showWith(six, [projectOf('p1', 'Taxes')])
    await screen.findByRole('list', { name: 'Taxes' })
    screen.getByRole('button', { name: 'Chat 5' }).focus()
    return rendered
  }
  const open = async (item?: string): Promise<void> => {
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Chat 5' }))
    const menu = await screen.findByRole('menu')
    if (item) fireEvent.click(within(menu).getByRole('menuitem', { name: item }))
  }
  /** The sixth becomes the newest, which puts the fifth beyond the limit. */
  async function sixthFirst(rendered: ReturnType<typeof renderWithStore>): Promise<void> {
    await push(rendered, {
      ...event('input.received', 2, { chatId: 'c6', requestId: 'q', text: 'Hi' }),
      time: 200
    } as Event)
    await waitFor(() => expect(titles()[0]).toBe('Chat 6'))
  }

  it('keeps the field of a chat being renamed, and lets the row go once another has the focus', async () => {
    const rendered = await onTheFifth()
    const renamed = { ...six[4]!, title: 'Renamed' }
    rendered.coreHttp.respond('PATCH', '/api/chats/c5', () => {
      // The list core gives from now on: the sixth first, the fifth with its new title.
      const newest = { ...six[5]!, updatedAt: 200 }
      rendered.coreHttp.answer('/api/chats', {
        seq: 3,
        chats: [newest, ...six.slice(0, 4), renamed]
      })
      return { body: { seq: 3, chat: renamed } }
    })
    await open('Rename')
    const field = await screen.findByRole('textbox', { name: 'Chat title' })
    await waitFor(() => expect(field).toHaveFocus())
    fireEvent.change(field, { target: { value: 'Renamed' } })

    await sixthFirst(rendered)

    expect(field).toBeInTheDocument()
    expect(field).toHaveValue('Renamed')
    expect(field).toHaveFocus()

    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() =>
      expect(coreWrites(rendered.coreHttp)).toEqual([
        { method: 'PATCH', path: '/api/chats/c5', body: { title: 'Renamed' } }
      ])
    )
    await waitFor(() => expect(within(list()).getByRole('button', { name: 'Renamed' })).toHaveFocus())
    expect(titles()).toHaveLength(6)

    within(list()).getByRole('button', { name: 'Chat 1' }).focus()

    await waitFor(() => expect(titles()).toHaveLength(5))
    expect(titles()).not.toContain('Renamed')
  })

  it('keeps the row of an open menu', async () => {
    const rendered = await onTheFifth()
    await open()

    await sixthFirst(rendered)

    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(titles()).toContain('Chat 5')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Chat 5' })).toHaveFocus())
    act(() => within(list()).getByRole('button', { name: 'Chat 1' }).focus())
    expect(titles()).toHaveLength(5)
  })

  it('keeps the row of an open delete dialog', async () => {
    const rendered = await onTheFifth()
    await open('Delete')
    const dialog = await screen.findByRole('dialog', { name: 'Delete chat' })
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus())

    await sixthFirst(rendered)

    expect(screen.getByRole('dialog', { name: 'Delete chat' })).toBeInTheDocument()
    expect(titles()).toContain('Chat 5')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    act(() => within(list()).getByRole('button', { name: 'Chat 1' }).focus())
    expect(titles()).toHaveLength(5)
  })

  it('lets the row go when the focus goes outside, not when it only leaves', async () => {
    const rendered = await onTheFifth()
    await sixthFirst(rendered)
    expect(titles()).toContain('Chat 5')

    act(() => (document.activeElement as HTMLElement).blur())
    expect(titles()).toContain('Chat 5')

    act(() => screen.getByRole('button', { name: 'Settings' }).focus())
    expect(titles()).toHaveLength(5)
    expect(titles()).not.toContain('Chat 5')
  })
})

describe('the … button of a chat', () => {
  it('is only on the open chat; a right click opens the menu of any', async () => {
    show([chat('c1', 'First'), chat('c2', 'Second')], { lastRoute: 'chat/c1' })
    const names = (): (string | null)[] =>
      within(chatList())
        .getAllByRole('button', { name: /^Actions for/ })
        .map((button) => button.getAttribute('aria-label'))
    await screen.findByTitle('Second')
    expect(names()).toEqual(['Actions for First'])

    fireEvent.contextMenu(row('Second'))
    expect(await screen.findByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    fireEvent.click(row('Second'))
    await waitFor(() => expect(names()).toEqual(['Actions for Second']))
  })
})

describe('chat actions', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  async function openActions(title: string): Promise<HTMLElement> {
    fireEvent.click(await opened(title))
    return screen.findByRole('menu')
  }

  const itemNames = (menu: HTMLElement): string[] =>
    within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent ?? '')

  async function startRename(title: string): Promise<HTMLInputElement> {
    fireEvent.click(within(await openActions(title)).getByRole('menuitem', { name: 'Rename' }))
    return (await screen.findByRole('textbox', { name: 'Chat title' })) as HTMLInputElement
  }

  const patches = (rendered: ReturnType<typeof renderWithStore>): unknown[] =>
    coreWrites(rendered.coreHttp).filter((write) => write.method === 'PATCH')

  const allItems = ['Pin', 'Rename', 'Branch', 'Move to project', 'Export…', 'Archive', 'Delete']

  it('offers Pin, Rename, Branch, Move to project, Export…, Archive and Delete from … and from a right-click', async () => {
    show([chat('c1', 'Trip to Cluj')])

    expect(itemNames(await openActions('Trip to Cluj'))).toEqual(allItems)
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    fireEvent.contextMenu(row('Trip to Cluj'))
    expect(itemNames(await screen.findByRole('menu'))).toEqual(allItems)
  })

  it.each<[string, Partial<ChatItem>, string[]]>([
    [
      'pinned',
      { pinnedAt: 1 },
      ['Unpin', 'Rename', 'Branch', 'Move to project', 'Export…', 'Archive', 'Delete']
    ],
    ['archived', { archivedAt: 1 }, ['Rename', 'Branch', 'Move to project', 'Export…', 'Unarchive', 'Delete']]
  ])('offers a %s chat its own items', async (_, filed, items) => {
    show([chat('c1', 'Trip to Cluj', filed)], {}, [], { 'chat.groups.archivedOpen': 'true' })

    expect(itemNames(await openActions('Trip to Cluj'))).toEqual(items)
  })

  it('puts one separator right before Delete in both menus', async () => {
    show([chat('c1', 'Trip to Cluj')])
    const beforeDelete = (menu: HTMLElement): void => {
      const separators = within(menu).getAllByRole('separator')
      expect(separators).toHaveLength(1)
      expect(
        separators[0].compareDocumentPosition(within(menu).getByRole('menuitem', { name: 'Delete' }))
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(itemNames(menu)).toEqual(allItems)
    }

    beforeDelete(await openActions('Trip to Cluj'))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    fireEvent.contextMenu(row('Trip to Cluj'))
    beforeDelete(await screen.findByRole('menu'))
  })

  it('keeps the separator before Delete on a host without files', async () => {
    show([chat('c1', 'Trip to Cluj')], {}, ['files'])
    const menu = await openActions('Trip to Cluj')

    const separator = within(menu).getByRole('separator')
    expect(separator.compareDocumentPosition(within(menu).getByRole('menuitem', { name: 'Delete' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    )
    expect(itemNames(menu)).toEqual(['Pin', 'Rename', 'Branch', 'Move to project', 'Archive', 'Delete'])
  })

  it('renames on Enter with the trimmed text', async () => {
    const rendered = show([chat('c1', 'Trip to Cluj')])
    rendered.coreHttp.respond('PATCH', '/api/chats/c1', () => ({
      body: { seq: 2, chat: chat('c1', 'Cluj in autumn', { titleSource: 'user' }) }
    }))
    const field = await startRename('Trip to Cluj')
    expect(field).toHaveValue('Trip to Cluj')
    await waitFor(() => expect(field).toHaveFocus())

    fireEvent.change(field, { target: { value: '  Cluj in autumn  ' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    await waitFor(() =>
      expect(patches(rendered)).toEqual([
        { method: 'PATCH', path: '/api/chats/c1', body: { title: 'Cluj in autumn' } }
      ])
    )
    expect(row('Cluj in autumn')).toHaveFocus()
  })

  it.each([
    ['Esc', 'Cluj in autumn', 'Escape'],
    ['an empty text', '   ', 'Enter']
  ])('sends nothing on %s', async (_, text, key) => {
    const rendered = show([chat('c1', 'Trip to Cluj')])
    const field = await startRename('Trip to Cluj')

    fireEvent.change(field, { target: { value: text } })
    fireEvent.keyDown(field, { key })

    await waitFor(() => expect(row('Trip to Cluj')).toHaveFocus())
    expect(screen.queryByRole('textbox', { name: 'Chat title' })).not.toBeInTheDocument()
    expect(patches(rendered)).toEqual([])
  })

  it('puts the old title back when the rename fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rendered = show([chat('c1', 'Trip to Cluj')])
    rendered.coreHttp.respond('PATCH', '/api/chats/c1', () => ({
      status: 500,
      body: { error: 'internal', message: 'disk full' }
    }))
    const field = await startRename('Trip to Cluj')

    fireEvent.change(field, { target: { value: 'Cluj in autumn' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    await waitFor(() => expect(error).toHaveBeenCalledWith('Could not rename the chat', expect.anything()))
    expect(screen.getByRole('alert')).toHaveTextContent('Disk full')
    expect(rowNames()).toEqual(['Trip to Cluj'])
  })

  it('exports through the host', async () => {
    const rendered = show([chat('c1', 'Trip to Cluj')])

    fireEvent.click(within(await openActions('Trip to Cluj')).getByRole('menuitem', { name: 'Export…' }))

    expect(rendered.platform.files.exportChat).toHaveBeenCalledWith('c1')
  })

  describe('the end of an export', () => {
    const ipcError = (channel: string, message: string): Error =>
      new Error(`Error invoking remote method '${channel}': Error: ${message}`)
    const messages = (): HTMLElement => screen.getByRole('status', { name: 'Messages' })
    const exported = async (
      set: (files: ReturnType<typeof renderWithStore>['platform']['files']) => void
    ): Promise<ReturnType<typeof renderWithStore>> => {
      const rendered = show([chat('c1', 'Trip to Cluj')])
      set(rendered.platform.files)
      await choose('Trip to Cluj', 'Export…')
      return rendered
    }

    it('says that the chat is saved, and shows its file', async () => {
      const { platform } = await exported((files) => files.exportChat.mockResolvedValue(true))

      expect(await within(messages()).findByText('Chat saved')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).toBeNull()
      fireEvent.click(within(messages()).getByRole('button', { name: 'Show in folder' }))

      expect(platform.files.showExport).toHaveBeenCalledExactlyOnceWith()
      await waitFor(() => expect(messages()).toBeEmptyDOMElement())
    })

    it('says nothing when it was cancelled', async () => {
      const { platform } = await exported((files) => files.exportChat.mockResolvedValue(false))

      await waitFor(() => expect(platform.files.exportChat).toHaveBeenCalled())
      await act(async () => {})
      expect(messages()).toBeEmptyDOMElement()
    })

    it('says why it failed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      await exported((files) =>
        files.exportChat.mockRejectedValue(ipcError('files:export-chat', 'the chat is gone'))
      )

      expect((await screen.findByRole('alert')).textContent).toBe('The chat is gone')
    })

    it('says why its file could not be shown', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      await exported((files) => {
        files.exportChat.mockResolvedValue(true)
        files.showExport.mockRejectedValue(
          ipcError('files:show-export', "The saved file isn't there anymore")
        )
      })

      fireEvent.click(await screen.findByRole('button', { name: 'Show in folder' }))

      expect((await screen.findByRole('alert')).textContent).toBe("The saved file isn't there anymore")
    })
  })

  it('leaves Export out on a host without files', async () => {
    show([chat('c1', 'Trip to Cluj')], {}, ['files'])

    expect(itemNames(await openActions('Trip to Cluj'))).toEqual([
      'Pin',
      'Rename',
      'Branch',
      'Move to project',
      'Archive',
      'Delete'
    ])
  })

  const filing = (type: string, seq: number, data: object, id = 'c1'): Event =>
    ({ type, stream: `chat:${id}`, seq, v: 1, time: 10, data }) as Event
  const choose = async (title: string, item: string): Promise<void> => {
    fireEvent.click(within(await openActions(title)).getByRole('menuitem', { name: item }))
  }
  const answerPatch = (rendered: ReturnType<typeof renderWithStore>, ...ids: string[]): void =>
    ids.forEach((id) =>
      rendered.coreHttp.respond('PATCH', `/api/chats/${id}`, () => ({
        body: { seq: 2, chat: chat(id, id) }
      }))
    )

  it.each<[string, Partial<ChatItem>, object, string, string]>([
    ['Pin', {}, { pinned: true }, 'chat.pinned', 'Pinned'],
    ['Unpin', { pinnedAt: 1 }, { pinned: false }, 'chat.pinned', 'Chats'],
    ['Archive', {}, { archived: true }, 'chat.archived', 'Archived'],
    ['Unarchive', { archivedAt: 1 }, { archived: false }, 'chat.archived', 'Chats']
  ])('%s writes one PATCH, and the row moves on the event', async (item, filed, body, type, group) => {
    const rendered = show([chat('c1', 'Trip to Cluj', filed)], {}, [], {
      'chat.groups.archivedOpen': 'true'
    })
    answerPatch(rendered, 'c1')

    await choose('Trip to Cluj', item)
    await waitFor(() => expect(patches(rendered)).toEqual([{ method: 'PATCH', path: '/api/chats/c1', body }]))
    expect(screen.queryByRole('list', { name: group })).not.toBeInTheDocument()

    await push(rendered, filing(type, 2, body))

    const list = await screen.findByRole('list', { name: group })
    expect(within(list).getByTitle('Trip to Cluj')).toBeInTheDocument()
    expect(patches(rendered)).toHaveLength(1)
  })

  describe('focus after a move', () => {
    const now = Date.now()
    const three = [
      chat('c1', 'First', { updatedAt: now }),
      chat('c2', 'Second', { updatedAt: now }),
      chat('c3', 'Third', { updatedAt: now })
    ]
    const menuByClick = async (title: string, item: string): Promise<void> => {
      ;(await opened(title)).focus()
      await choose(title, item)
    }
    const menuByRightClick = async (title: string, item: string): Promise<void> => {
      row(title).focus()
      fireEvent.contextMenu(row(title))
      fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: item }))
    }
    async function moveRow(
      chats: ChatItem[],
      title: string,
      item: 'Pin' | 'Archive',
      menu = menuByClick
    ): Promise<ReturnType<typeof renderWithStore>> {
      const rendered = show(chats)
      const id = chats.find((entry) => entry.title === title)!.id
      answerPatch(rendered, id)
      await screen.findByRole('list', { name: 'Chats' })
      await menu(title, item)
      await waitFor(() => expect(patches(rendered)).toHaveLength(1))
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
      await push(
        rendered,
        item === 'Pin'
          ? filing('chat.pinned', 2, { pinned: true }, id)
          : filing('chat.archived', 2, { archived: true }, id)
      )
      return rendered
    }

    it.each([
      ['…', menuByClick],
      ['a right-click', menuByRightClick]
    ])('goes to the next row when %s archived one with the focus', async (_, menu) => {
      await moveRow(three, 'Second', 'Archive', menu)

      await waitFor(() => expect(row('Third')).toHaveFocus())
    })

    it('goes to the row before when the last one is pinned', async () => {
      await moveRow(three, 'Third', 'Pin')

      await waitFor(() => expect(row('Second')).toHaveFocus())
    })

    it('passes over the branches that leave with the row', async () => {
      const branch = chat('c4', 'First (branch)', {
        updatedAt: now,
        branchedFrom: { chatId: 'c1', title: 'First' }
      })
      await moveRow([branch, ...three], 'First', 'Archive')

      await waitFor(() => expect(row('Second')).toHaveFocus())
    })

    it('goes to the first button of the list when the only row of all is moved', async () => {
      await moveRow([three[0]!], 'First', 'Archive')

      await waitFor(() => expect(newChatInChats()).toHaveFocus())
    })

    it('stays in the message box', async () => {
      const rendered = show(three, { lastRoute: 'chat/c1' })
      answerPatch(rendered, 'c2')
      await screen.findByRole('list', { name: 'Chats' })
      await menuByClick('Second', 'Archive')
      await waitFor(() => expect(patches(rendered)).toHaveLength(1))
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
      const box = await screen.findByRole('textbox', { name: 'Message' })
      box.focus()

      await push(rendered, filing('chat.archived', 2, { archived: true }, 'c2'))

      await waitFor(() => expect(rowNames()).toEqual(['First', 'Third']))
      expect(box).toHaveFocus()
    })

    it('does not move when core refuses, which is logged', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const rendered = show(three)
      rendered.coreHttp.respond('PATCH', '/api/chats/c2', () => ({
        status: 500,
        body: { error: 'internal', message: 'disk full' }
      }))
      await screen.findByRole('list', { name: 'Chats' })

      await menuByRightClick('Second', 'Archive')

      await waitFor(() => expect(error).toHaveBeenCalledWith('Could not archive the chat', expect.anything()))
      expect(rowNames()).toEqual(['First', 'Second', 'Third'])
      await waitFor(() => expect(row('Second')).toHaveFocus())
    })
  })

  it.each<[string, Partial<ChatItem>, string, string]>([
    ['Branch', {}, 'POST', '/api/chats/c1/branch'],
    ['Pin', {}, 'PATCH', '/api/chats/c1'],
    ['Unpin', { pinnedAt: 1 }, 'PATCH', '/api/chats/c1'],
    ['Archive', {}, 'PATCH', '/api/chats/c1'],
    ['Unarchive', { archivedAt: 1 }, 'PATCH', '/api/chats/c1'],
    ['Delete', {}, 'DELETE', '/api/chats/c1']
  ])('%s says why it failed', async (item, filed, method, path) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rendered = show([chat('c1', 'Trip to Cluj', filed)], {}, [], {
      'chat.groups.archivedOpen': 'true'
    })
    rendered.coreHttp.respond(method, path, () => ({
      status: 500,
      body: { error: 'internal', message: 'disk full' }
    }))

    await choose('Trip to Cluj', item)
    if (item === 'Delete') {
      const dialog = await screen.findByRole('dialog', { name: 'Delete chat' })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    }

    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full')
  })

  it('says nothing about deleting a chat that is gone already', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rendered = show([chat('c1', 'Trip to Cluj')])
    rendered.coreHttp.respond('DELETE', '/api/chats/c1', () => ({
      status: 404,
      body: { error: 'chat_not_found', message: 'no chat with that id' }
    }))

    await choose('Trip to Cluj', 'Delete')
    const dialog = await screen.findByRole('dialog', { name: 'Delete chat' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(error).toHaveBeenCalledWith('Could not delete the chat', expect.anything()))
    expect(screen.getByRole('status', { name: 'Messages' })).toBeEmptyDOMElement()
  })

  it('Branch posts no seq and opens the new chat', async () => {
    const rendered = show([chat('c1', 'Trip to Cluj')])
    rendered.coreHttp.respond('POST', '/api/chats/c1/branch', () => ({
      status: 201,
      body: { chatId: 'c9', seq: 5 }
    }))

    fireEvent.click(within(await openActions('Trip to Cluj')).getByRole('menuitem', { name: 'Branch' }))

    await waitFor(() => expect(routePath(selectRoute(rendered.store.getState()))).toBe('chat/c9'))
    expect(coreWrites(rendered.coreHttp)).toContainEqual({
      method: 'POST',
      path: '/api/chats/c1/branch',
      body: {}
    })
  })

  it('a refused Branch is logged and leaves the route', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rendered = show([chat('c1', 'Trip to Cluj')])
    rendered.coreHttp.respond('POST', '/api/chats/c1/branch', () => ({
      status: 400,
      body: { error: 'bad_request', message: 'seq must be a finished answer of this chat' }
    }))

    fireEvent.click(within(await openActions('Trip to Cluj')).getByRole('menuitem', { name: 'Branch' }))

    await waitFor(() => expect(error).toHaveBeenCalledWith('Could not branch the chat', expect.anything()))
    expect(routePath(selectRoute(rendered.store.getState()))).toBe('chat/c1')
  })

  it('asks before deleting, and deletes only on Delete', async () => {
    const rendered = show([chat('c1', 'Trip to Cluj')])
    rendered.coreHttp.respond('DELETE', '/api/chats/c1', () => ({ status: 204 }))
    const deletes = (): unknown[] =>
      coreWrites(rendered.coreHttp).filter((write) => write.method === 'DELETE')

    fireEvent.click(within(await openActions('Trip to Cluj')).getByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete chat' })
    expect(
      within(dialog).getByText("Are you sure you want to delete “Trip to Cluj”? This can't be undone.")
    ).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(deletes()).toEqual([])

    fireEvent.click(within(await openActions('Trip to Cluj')).getByRole('menuitem', { name: 'Delete' }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }))

    await waitFor(() =>
      expect(deletes()).toEqual([{ method: 'DELETE', path: '/api/chats/c1', body: undefined }])
    )
  })

  it('cuts a long title to 60 characters in the delete question', async () => {
    const long = 'abcdefghij'.repeat(7)
    show([chat('c1', long)])

    fireEvent.click(within(await openActions(long)).getByRole('menuitem', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete chat' })

    expect(
      within(dialog).getByText(
        `Are you sure you want to delete “${long.slice(0, 60)}…”? This can't be undone.`
      )
    ).toBeInTheDocument()
  })
})

describe('Move to project', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const now = Date.now()
  const taxes = projectOf('p1', 'Taxes')
  const kitchen = projectOf('p2', 'Kitchen')
  // Kitchen holds the newer chat, so it is first in the sidebar.
  const chats = [
    chat('c1', 'Stove', { projectId: 'p2', updatedAt: now }),
    chat('c2', 'Records', { projectId: 'p1', updatedAt: now - 1 }),
    chat('c3', 'First', { updatedAt: now - 2 }),
    chat('c4', 'Second', { updatedAt: now - 3 }),
    chat('c5', 'Third', { updatedAt: now - 4 })
  ]

  function showProjects(
    list: ChatItem[] = chats,
    storage: Record<string, string> = {},
    projects: ProjectItem[] = [taxes, kitchen]
  ): ReturnType<typeof renderWithStore> {
    const rendered = show(list, {}, [], storage)
    rendered.coreHttp.answer('/api/projects', { seq: 1, projects })
    for (const item of list) {
      rendered.coreHttp.respond('PATCH', `/api/chats/${item.id}`, () => ({
        body: { seq: 2, chat: item }
      }))
    }
    return rendered
  }

  const projectChats = (name: string): HTMLElement => screen.getByRole('list', { name })
  const anyRow = (title: string): HTMLElement => screen.getByRole('button', { name: new RegExp(`^${title}`) })
  const moved = (seq: number, id: string, projectId: string): Event =>
    ({ type: 'chat.project', stream: `chat:${id}`, seq, v: 1, time: 10, data: { projectId } }) as Event
  const writes = (rendered: ReturnType<typeof renderWithStore>): unknown[] =>
    coreWrites(rendered.coreHttp).map(({ method, path, body }) => ({ method, path, body }))
  const patch = (id: string, projectId: string): object => ({
    method: 'PATCH',
    path: `/api/chats/${id}`,
    body: { projectId }
  })
  const closed = (): Promise<void> =>
    waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    })
  const choiceNames = (): string[] =>
    screen.getAllByRole('menuitemradio').map((item) => item.textContent ?? '')

  /** Opens the submenu of a chat's … menu (or its right-click menu). */
  async function openMove(title: string, by: '…' | 'right-click' = '…'): Promise<void> {
    await screen.findByTitle(title)
    // The projects are read with the chats; the rows wait for both.
    if (by === '…') {
      const actions = await opened(title)
      actions.focus()
      fireEvent.click(actions)
    } else {
      anyRow(title).focus()
      fireEvent.contextMenu(anyRow(title))
    }
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to project' }))
    await screen.findByRole('menuitemradio', { name: 'No project' })
  }
  const choose = (name: string): void => {
    fireEvent.click(screen.getByRole('menuitemradio', { name }))
  }

  it.each(['…', 'right-click'] as const)(
    'offers no project, the projects in the sidebar order and a new one from %s, the own one checked',
    async (by) => {
      const rendered = showProjects()

      await openMove('Records', by)

      expect(choiceNames()).toEqual(['No project', 'Kitchen', 'Taxes'])
      expect(screen.getByRole('menuitemradio', { name: 'Taxes' })).toHaveAttribute('aria-checked', 'true')
      expect(screen.getByRole('menuitemradio', { name: 'Kitchen' })).toHaveAttribute('aria-checked', 'false')
      expect(screen.getByRole('menuitemradio', { name: 'No project' })).toHaveAttribute(
        'aria-checked',
        'false'
      )
      const create = screen.getByRole('menuitem', { name: 'New project…' })
      const last = screen.getByRole('menuitemradio', { name: 'Taxes' })
      const separators = screen.getAllByRole('separator')
      expect(
        separators.some(
          (separator) =>
            last.compareDocumentPosition(separator) & Node.DOCUMENT_POSITION_FOLLOWING &&
            separator.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING
        )
      ).toBe(true)

      choose('Taxes')

      await closed()
      expect(writes(rendered)).toEqual([])
    }
  )

  it('checks No project for a chat without one', async () => {
    showProjects()

    await openMove('First')

    expect(screen.getByRole('menuitemradio', { name: 'No project' })).toHaveAttribute('aria-checked', 'true')
  })

  it('scrolls the checked project into view, in one box with No project but not New project…', async () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    showProjects()

    await openMove('Records')

    const checked = screen.getByRole('menuitemradio', { name: 'Taxes' })
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    expect(scrollIntoView.mock.contexts).toContain(checked)
    const scrolls = checked.parentElement!
    expect(scrolls).toContainElement(screen.getByRole('menuitemradio', { name: 'Kitchen' }))
    expect(scrolls).toContainElement(screen.getByRole('menuitemradio', { name: 'No project' }))
    expect(scrolls).not.toContainElement(screen.getByRole('menuitem', { name: 'New project…' }))
  })

  it('works by the keyboard: Right opens the submenu, Left closes it', async () => {
    const rendered = showProjects()
    const actions = await opened('First')
    actions.focus()
    fireEvent.click(actions)
    const trigger = await screen.findByRole('menuitem', { name: 'Move to project' })

    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowRight' })
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'No project' })).toHaveFocus())

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })
    await waitFor(() => expect(screen.queryByRole('menuitemradio')).not.toBeInTheDocument())
    expect(trigger).toHaveFocus()

    fireEvent.keyDown(trigger, { key: 'ArrowRight' })
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'No project' })).toHaveFocus())
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Kitchen' })).toHaveFocus())
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' })

    await waitFor(() => expect(writes(rendered)).toEqual([patch('c3', 'p2')]))
  })

  it('gives the focus of a chat moved out of Chats to the nearest row, and unfolds its project', async () => {
    const rendered = showProjects(chats, { 'chat.groups.folded': '["p1"]' })
    await openMove('Second')

    choose('Taxes')
    await closed()
    await waitFor(() => expect(writes(rendered)).toEqual([patch('c4', 'p1')]))
    expect(within(sidebarNav()).getByRole('button', { name: 'Taxes' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
    await push(rendered, moved(2, 'c4', 'p1'))

    await waitFor(() => expect(within(projectChats('Taxes')).getByTitle('Second')).toBeInTheDocument())
    await waitFor(() => expect(anyRow('Third')).toHaveFocus())
  })

  it('gives the focus of a chat moved out of a project to the row after it', async () => {
    const rendered = showProjects()
    await openMove('Stove', 'right-click')

    choose('No project')
    await closed()
    await waitFor(() => expect(writes(rendered)).toEqual([patch('c1', '')]))
    await push(rendered, moved(2, 'c1', ''))

    await waitFor(() => expect(within(chatList()).getByTitle('Stove')).toBeInTheDocument())
    await waitFor(() => expect(anyRow('Records')).toHaveFocus())
  })

  it('leaves the row where it is when core refuses, which is logged', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rendered = showProjects()
    rendered.coreHttp.respond('PATCH', '/api/chats/c4', () => ({
      status: 404,
      body: { error: 'project_not_found', message: 'no such project' }
    }))
    await openMove('Second')

    choose('Taxes')

    await waitFor(() =>
      expect(error).toHaveBeenCalledWith('Could not move the chat to the project', expect.anything())
    )
    expect(within(chatList()).getByTitle('Second')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('No such project')
  })

  it('says why the move into a project just made failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rendered = showProjects()
    const made = projectOf('p9', 'Garden')
    rendered.coreHttp.respond('POST', '/api/projects', () => ({
      status: 201,
      body: { seq: 2, project: made }
    }))
    rendered.coreHttp.respond('PATCH', '/api/chats/c4', () => ({
      status: 500,
      body: { error: 'internal', message: 'disk full' }
    }))
    await openMove('Second')

    fireEvent.click(screen.getByRole('menuitem', { name: 'New project…' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Name' }), { target: { value: 'Garden' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full')
  })

  it('makes a new project for the chat, after a name in use, and leaves the page alone', async () => {
    const rendered = showProjects()
    const made = projectOf('p9', 'Garden')
    rendered.coreHttp.respond('POST', '/api/projects', (call) => {
      if ((call.body as { name: string }).name === 'Kitchen') {
        return { status: 409, body: { error: 'project_exists', message: 'a project has this name' } }
      }
      rendered.coreHttp.answer('/api/projects', { seq: 2, projects: [made, taxes, kitchen] })
      return { status: 201, body: { seq: 2, project: made } }
    })
    await openMove('Second')

    fireEvent.click(screen.getByRole('menuitem', { name: 'New project…' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    const field = within(dialog).getByRole('textbox', { name: 'Name' })
    fireEvent.change(field, { target: { value: 'Kitchen' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'There is already a project with this name.'
    )
    expect(writes(rendered).filter((write) => (write as { method: string }).method === 'PATCH')).toEqual([])

    fireEvent.change(field, { target: { value: 'Garden' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))

    await waitFor(() => expect(writes(rendered)).toContainEqual(patch('c4', 'p9')))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(routePath(selectRoute(rendered.store.getState()))).toBe('chat/c4')
    await push(rendered, moved(2, 'c4', 'p9'))
    await waitFor(() => expect(within(projectChats('Garden')).getByTitle('Second')).toBeInTheDocument())
    await waitFor(() => expect(anyRow('Third')).toHaveFocus())
  })

  it('changes nothing when New project is cancelled', async () => {
    const rendered = showProjects()
    await openMove('Second')
    fireEvent.click(screen.getByRole('menuitem', { name: 'New project…' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(writes(rendered)).toEqual([])
    expect(screen.getByRole('button', { name: 'Actions for Second' })).toHaveFocus()
  })

  it('moves a chat alone: its two branches become rows of their own where they were', async () => {
    const branch = (id: string, title: string): ChatItem =>
      chat(id, title, { updatedAt: now, branchedFrom: { chatId: 'c3', title: 'First' } })
    const source = chat('c3', 'First', { updatedAt: now })
    const rendered = showProjects([source, branch('c6', 'Branch one'), branch('c7', 'Branch two')])
    await openMove('First')

    choose('Taxes')
    await closed()
    await waitFor(() => expect(writes(rendered)).toEqual([patch('c3', 'p1')]))
    await push(rendered, moved(2, 'c3', 'p1'))

    await waitFor(() => expect(within(projectChats('Taxes')).getByTitle('First')).toBeInTheDocument())
    expect(within(chatList()).getByTitle('Branch one')).toBeInTheDocument()
    expect(within(chatList()).getByTitle('Branch two')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Branches of First' })).not.toBeInTheDocument()
    await waitFor(() => expect(anyRow('Branch one')).toHaveFocus())
  })
})
