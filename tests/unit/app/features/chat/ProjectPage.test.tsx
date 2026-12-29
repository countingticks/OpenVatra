import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coreApi } from '@app/core/coreApi'
import type { ChatItem, Event, ProjectItem, Transcript } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { selectSched } from '@app/features/runs'
import { Shell } from '@app/shell/Shell'
import { routePath } from '@app/store/route'
import { navigated, selectCanGoBack, selectRoute } from '@app/store/uiSlice'
import { coreWrites } from '../../../fakeCoreHttp'
import { renderWithStore } from '../../../renderWithStore'

const now = Date.now()

const project = (id: string, name: string): ProjectItem => ({ id, name, instructions: '', createdAt: 1 })
const chat = (id: string, title: string, overrides: Partial<ChatItem> = {}): ChatItem => ({
  id,
  title,
  titleSource: 'auto',
  model: 'tiny',
  createdAt: 0,
  updatedAt: now,
  activeRun: null,
  projectId: 'p1',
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

const taxes = project('p1', 'Taxes 2026')

/** The app on the page of p1, with these projects and chats. */
function show(
  projects: ProjectItem[],
  chats: ChatItem[] = [],
  lastRoute = 'chat/project/p1'
): ReturnType<typeof renderWithStore> {
  const rendered = renderWithStore(<Shell />, { lastRoute }, { models: [tiny] })
  rendered.coreHttp.answer('/api/projects', { seq: 1, projects })
  rendered.coreHttp.answer('/api/chats', { seq: 1, chats })
  for (const item of chats) {
    rendered.coreHttp.answer(`/api/chats/${item.id}`, { seq: 1, chat: item })
    rendered.coreHttp.answer(`/api/chats/${item.id}/messages`, transcript)
  }
  return rendered
}

const main = (): HTMLElement => screen.getByRole('main')
const sidebarNav = (): HTMLElement => screen.getByRole('navigation', { name: 'Chats' })
const heading = (name: string): Promise<HTMLElement> =>
  within(main()).findByRole('heading', { level: 1, name })
const path = (rendered: ReturnType<typeof renderWithStore>): string =>
  routePath(selectRoute(rendered.store.getState()))

async function push(rendered: ReturnType<typeof renderWithStore>, ...events: Event[]): Promise<void> {
  await waitFor(() => expect(rendered.coreHttp.openStreams()).toBeGreaterThan(0))
  act(() => events.forEach((data) => rendered.coreHttp.push({ data })))
}

describe('ProjectPage', () => {
  it('holds no list of chats and no menu', async () => {
    show([taxes], [chat('c1', 'Standard deduction')])
    await heading('Taxes 2026')

    expect(await within(main()).findByRole('textbox', { name: 'Instructions' })).toBeInTheDocument()
    expect(within(main()).queryByRole('region', { name: 'Chats' })).not.toBeInTheDocument()
    expect(within(main()).queryByTitle('Standard deduction')).not.toBeInTheDocument()
    expect(within(main()).queryByRole('button', { name: /^Actions for/ })).not.toBeInTheDocument()
  })

  it('is drawn while the chats are still loading', async () => {
    const rendered = show([taxes])
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url).pathname === '/api/chats') await new Promise<never>(() => {})
      return original(input, init)
    }

    expect(await heading('Taxes 2026')).toBeInTheDocument()
    expect(within(main()).getByRole('textbox', { name: 'Instructions' })).toBeInTheDocument()
    expect(coreApi.endpoints.listChats.select({})(rendered.store.getState()).status).toBe('pending')
  })

  it('draws nothing while the projects load', async () => {
    const rendered = show([taxes])
    let release = (): void => {}
    const opened = new Promise<void>((resolve) => {
      release = resolve
    })
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url).pathname === '/api/projects') await opened
      return original(input, init)
    }
    await waitFor(() =>
      expect(coreApi.endpoints.listProjects.select()(rendered.store.getState()).status).toBe('pending')
    )
    await waitFor(() =>
      expect(coreApi.endpoints.listChats.select({})(rendered.store.getState()).status).toBe('fulfilled')
    )
    expect(main()).toHaveTextContent('')
    expect(within(main()).queryByRole('button')).not.toBeInTheDocument()

    act(() => release())

    expect(await heading('Taxes 2026')).toBeInTheDocument()
  })

  it('says that a project is gone, and leads to a new chat', async () => {
    const rendered = show([project('p2', 'Kitchen')])

    expect(await within(main()).findByText("This project doesn't exist anymore.")).toBeInTheDocument()
    fireEvent.click(within(main()).getByRole('button', { name: 'New chat' }))

    expect(path(rendered)).toBe('chat')
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  })

  it('says so when the projects could not be loaded', async () => {
    const rendered = renderWithStore(<Shell />, { lastRoute: 'chat/project/p1' }, { models: [tiny] })
    rendered.coreHttp.answer('/api/chats', { seq: 1, chats: [chat('c1', 'Loose', { projectId: undefined })] })
    rendered.coreHttp.answer('/api/projects', { error: 'internal', message: 'disk full' }, { status: 500 })

    expect(await within(main()).findByText("Projects couldn't be loaded")).toBeInTheDocument()
    const retry = within(main()).getByRole('button', { name: 'Try again' })
    const query = (): { isError: boolean } =>
      coreApi.endpoints.listProjects.select()(rendered.store.getState())
    let release = (): void => {}
    const opened = new Promise<void>((resolve) => {
      release = resolve
    })
    const reach = globalThis.fetch
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url).pathname === '/api/projects') await opened
      return reach(input, init)
    })

    retry.focus()
    fireEvent.click(retry)
    await waitFor(() => expect(query().isError).toBe(false))

    expect(retry).toHaveFocus()
    expect(within(main()).getByText("Projects couldn't be loaded")).toBeInTheDocument()
    expect(within(sidebarNav()).getByRole('list', { name: 'Chats' })).toBeInTheDocument()

    await act(async () => release())
    await waitFor(() => expect(query().isError).toBe(true))
    expect(within(main()).getByText("Projects couldn't be loaded")).toBeInTheDocument()
    expect(retry).toHaveFocus()

    rendered.coreHttp.answer('/api/projects', { seq: 1, projects: [taxes] })
    fireEvent.click(retry)

    expect(await heading('Taxes 2026')).toBeInTheDocument()
  })

  it.each([
    ['the page', 'chat/project/p1'],
    ['a new chat in it', 'chat/project/p1/new']
  ])('leads to a new chat when the project is deleted while %s is open', async (_, route) => {
    const rendered = show([taxes, project('p2', 'Kitchen')], [], route)
    const deleted = (seq: number, id: string): Event =>
      ({ type: 'project.deleted', stream: 'system', seq, v: 1, time: 0, data: { projectId: id } }) as Event
    // Once the marker is there, the event before it has been applied.
    const marker = {
      type: 'sched.state',
      stream: 'system',
      v: 1,
      time: 0,
      data: { holder: 'x', waiting: [] }
    }

    await push(rendered, deleted(2, 'p2'), marker as Event)
    await waitFor(() => expect(selectSched(rendered.store.getState())?.holder).toBe('x'))
    expect(path(rendered)).toBe(route)

    await push(rendered, deleted(3, 'p1'))

    await waitFor(() => expect(path(rendered)).toBe('chat'))
    expect(selectCanGoBack(rendered.store.getState())).toBe(false)
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  })

  it('opens a chat from its row in the sidebar, and Back returns to the page', async () => {
    const rendered = show([taxes], [chat('c1', 'Standard deduction')])
    await heading('Taxes 2026')

    fireEvent.click(await within(sidebarNav()).findByTitle('Standard deduction'))
    expect(path(rendered)).toBe('chat/c1')
    expect(await heading('Standard deduction')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    expect(path(rendered)).toBe('chat/project/p1')
    expect(await heading('Taxes 2026')).toBeInTheDocument()
  })

  it("offers no chat's files in the side panel, and asks for no transcript", async () => {
    const rendered = show([taxes])
    await heading('Taxes 2026')

    fireEvent.click(screen.getByRole('button', { name: 'Side panel' }))

    const panel = await screen.findByRole('region', { name: 'Side panel' })
    expect(within(panel).getByRole('button', { name: /^Open a file/ })).toBeInTheDocument()
    expect(rendered.coreHttp.requests.filter(({ url }) => url.includes('/messages'))).toEqual([])
  })

  it('leaves the project with the + beside Chats and stays in it with Ctrl+N', async () => {
    const outside = chat('c9', 'Outside', { projectId: undefined })
    const rendered = show([taxes], [outside], 'chat/project/p1/new')
    await within(main()).findByRole('button', { name: 'Project: Taxes 2026' })

    fireEvent.click(await within(sidebarNav()).findByRole('button', { name: 'New chat' }))

    expect(path(rendered)).toBe('chat')
    expect(within(main()).queryByRole('button', { name: /^Project / })).not.toBeInTheDocument()

    act(() => {
      rendered.store.dispatch(navigated({ tab: 'chat', projectId: 'p1', newChat: true }))
    })
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true })

    expect(path(rendered)).toBe('chat/project/p1/new')
    expect(within(main()).getByRole('button', { name: 'Project: Taxes 2026' })).toBeInTheDocument()
  })
})

type Rendered = ReturnType<typeof renderWithStore>

const patches = (rendered: Rendered): unknown[] =>
  coreWrites(rendered.coreHttp).filter((write) => write.method === 'PATCH')
const patch = (body: object): object => ({ method: 'PATCH', path: '/api/projects/p1', body })
const answerPatch = (rendered: Rendered, status = 200): void =>
  rendered.coreHttp.respond('PATCH', '/api/projects/p1', () =>
    status === 200
      ? { body: { seq: 2, project: taxes } }
      : status === 409
        ? { status, body: { error: 'project_exists', message: 'a project has this name' } }
        : { status, body: { error: 'internal', message: 'disk full' } }
  )

describe('ProjectPage: instructions', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const box = (): Promise<HTMLElement> => within(main()).findByRole('textbox', { name: 'Instructions' })
  const commit = (field: HTMLElement, text: string): void => {
    fireEvent.focus(field)
    fireEvent.change(field, { target: { value: text } })
    fireEvent.blur(field)
  }

  it('saves them on leaving the box, and says what they are for', async () => {
    const rendered = show([taxes])
    answerPatch(rendered)
    const field = await box()
    expect(field).toHaveAccessibleDescription('Added to every chat in this project')

    commit(field, 'Answer in Romanian.')

    await waitFor(() => expect(patches(rendered)).toEqual([patch({ instructions: 'Answer in Romanian.' })]))
    expect(field).toHaveValue('Answer in Romanian.')
  })

  it('says that a save failed, until the next one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const rendered = show([taxes])
    answerPatch(rendered, 500)
    const field = await box()

    commit(field, 'Be brief.')

    expect(await within(main()).findByText("Couldn't save. Try again.")).toBeInTheDocument()
    expect(field).toHaveValue('Be brief.')

    answerPatch(rendered)
    commit(field, 'Be brief and kind.')

    await waitFor(() =>
      expect(within(main()).queryByText("Couldn't save. Try again.")).not.toBeInTheDocument()
    )
    expect(patches(rendered)).toHaveLength(2)
  })

  it("starts another project's page with its own text", async () => {
    show([
      { ...taxes, instructions: 'About taxes' },
      { ...project('p2', 'Kitchen'), instructions: 'About food' }
    ])
    const field = await box()
    expect(field).toHaveValue('About taxes')
    fireEvent.focus(field)
    fireEvent.change(field, { target: { value: 'half typed' } })

    fireEvent.contextMenu(within(sidebarNav()).getByTitle('Kitchen'))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Project settings' }))

    await heading('Kitchen')
    expect(await box()).toHaveValue('About food')
  })
})
