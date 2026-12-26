import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ChatItem, Event, ProjectItem, Transcript } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { routePath } from '@app/store/route'
import { selectRoute } from '@app/store/uiSlice'
import { coreWrites } from '../../../fakeCoreHttp'
import { renderWithStore } from '../../../renderWithStore'

const now = Date.now()

const project = (id: string, name: string, createdAt = 0): ProjectItem => ({
  id,
  name,
  instructions: '',
  createdAt
})
const chat = (id: string, title: string, overrides: Partial<ChatItem> = {}): ChatItem => ({
  id,
  title,
  titleSource: 'auto',
  model: 'tiny',
  updatedAt: now,
  activeRun: null,
  ...overrides
})
/** n projects, the first the newest. */
const projectsOf = (n: number): ProjectItem[] =>
  Array.from({ length: n }, (_, i) => project(`p${i + 1}`, `Project ${i + 1}`, n - i))
/** n chats of p1, the first the newest. */
const chatsOf = (n: number): ChatItem[] =>
  Array.from({ length: n }, (_, i) =>
    chat(`c${i + 1}`, `Chat ${i + 1}`, { projectId: 'p1', updatedAt: now - i })
  )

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
  context: { used: 0, size: 0, parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 } }
}

type Rendered = ReturnType<typeof renderWithStore>
type Failure = { error: string; message: string }
const failure: Failure = { error: 'internal', message: 'disk full' }

/** The app with these projects and chats; null for a list core can't give. */
function show(
  projects: ProjectItem[] | null,
  chats: ChatItem[] | null = [],
  { lastRoute = 'chat', storage = {} }: { lastRoute?: string; storage?: Record<string, string> } = {}
): Rendered {
  const rendered = renderWithStore(<Shell />, { lastRoute }, { models: [tiny], storage })
  const { coreHttp } = rendered
  if (projects) coreHttp.answer('/api/projects', { seq: 1, projects })
  else coreHttp.answer('/api/projects', failure, { status: 500 })
  if (chats) coreHttp.answer('/api/chats', { seq: 1, chats })
  else coreHttp.answer('/api/chats', failure, { status: 500 })
  for (const item of chats ?? []) {
    coreHttp.answer(`/api/chats/${item.id}`, { seq: 1, chat: item })
    coreHttp.answer(`/api/chats/${item.id}/messages`, transcript)
  }
  return rendered
}

const section = (): HTMLElement => screen.getByRole('region', { name: 'Projects' })
const projectList = (): Promise<HTMLElement> => within(section()).findByRole('list', { name: 'Projects' })
/** The names in the section, from the top: of projects and of their chats. */
const rowNames = (): string[] =>
  within(section())
    .queryAllByRole('button', { name: (_, element) => element.hasAttribute('title') })
    .map((row) => row.getAttribute('title') ?? '')
const chevron = (name: string): HTMLElement =>
  within(section()).getByRole('button', { name: `Chats of ${name}` })
const path = (rendered: Rendered): string => routePath(selectRoute(rendered.store.getState()))
const stored = (rendered: Rendered): unknown =>
  rendered.platform.storage.set.mock.calls.findLast(([key]) => key === 'chat.projects.open')?.[1]

async function push(rendered: Rendered, ...events: Event[]): Promise<void> {
  await waitFor(() => expect(rendered.coreHttp.openStreams()).toBeGreaterThan(0))
  act(() => events.forEach((data) => rendered.coreHttp.push({ data })))
}

describe('ProjectSection', () => {
  it('stands above the chats, and is only a heading without projects', async () => {
    show([], [chat('c1', 'Trip to Cluj')])
    await screen.findByTitle('Trip to Cluj')

    const headings = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)
    expect(headings).toEqual(['Projects', 'Chats'])
    expect(within(section()).getByRole('button', { name: 'New project' })).toBeInTheDocument()
    expect(within(section()).queryByRole('list')).not.toBeInTheDocument()
  })

  it('opens the page of a project from its name, and marks it', async () => {
    const rendered = show([project('p1', 'Taxes'), project('p2', 'Kitchen')])
    await projectList()

    fireEvent.click(within(section()).getByRole('button', { name: 'Taxes' }))

    expect(path(rendered)).toBe('chat/project/p1')
    expect(within(section()).getByRole('button', { name: 'Taxes' })).toHaveAttribute('aria-current', 'page')
    expect(within(section()).getByRole('button', { name: 'Kitchen' })).not.toHaveAttribute('aria-current')
  })

  it('starts folded, folds out its chats, and is as it was left the next time', async () => {
    const projects = [project('p1', 'Taxes'), project('p2', 'Kitchen')]
    const chats = [chat('c1', 'Standard deduction', { projectId: 'p1' }), chat('c2', 'Trip to Cluj')]
    const first = show(projects, chats, { storage: { 'chat.projects.open': '["gone"]' } })
    await projectList()
    expect(rowNames()).toEqual(['Taxes', 'Kitchen'])
    expect(chevron('Taxes')).toHaveAttribute('aria-expanded', 'false')
    expect(within(section()).queryByRole('button', { name: 'Chats of Kitchen' })).not.toBeInTheDocument()

    fireEvent.click(chevron('Taxes'))

    expect(chevron('Taxes')).toHaveAttribute('aria-expanded', 'true')
    expect(rowNames()).toEqual(['Taxes', 'Standard deduction', 'Kitchen'])
    expect(
      within(screen.getByRole('list', { name: 'Taxes' })).getByTitle('Standard deduction')
    ).toBeInTheDocument()
    // Without the one that is gone.
    expect(stored(first)).toBe('["p1"]')
    first.unmount()

    const second = show(projects, chats, { storage: { 'chat.projects.open': '["p1"]' } })
    await projectList()
    expect(rowNames()).toEqual(['Taxes', 'Standard deduction', 'Kitchen'])

    fireEvent.click(chevron('Taxes'))
    expect(rowNames()).toEqual(['Taxes', 'Kitchen'])
    expect(stored(second)).toBeNull()
  })

  it('shows five projects, all of them, and five again', async () => {
    show(projectsOf(7))
    await projectList()
    expect(rowNames()).toEqual(['Project 1', 'Project 2', 'Project 3', 'Project 4', 'Project 5'])

    fireEvent.click(within(section()).getByRole('button', { name: 'Show 2 more' }))
    expect(rowNames()).toHaveLength(7)

    fireEvent.click(within(section()).getByRole('button', { name: 'Show fewer' }))
    expect(rowNames()).toHaveLength(5)
  })

  it('shows the five newest chats of an open project, and the page has the others', async () => {
    const rendered = show([project('p1', 'Taxes')], chatsOf(7), {
      storage: { 'chat.projects.open': '["p1"]' }
    })
    await projectList()
    expect(rowNames()).toEqual(['Taxes', 'Chat 1', 'Chat 2', 'Chat 3', 'Chat 4', 'Chat 5'])

    fireEvent.click(within(section()).getByRole('button', { name: '2 more chats of Taxes' }))

    expect(path(rendered)).toBe('chat/project/p1')
  })

  it('always draws the open chat and its project, folded or not', async () => {
    const chats = chatsOf(7).map((item) => ({ ...item, projectId: 'p7' }))
    // Its chats would put it first; as old as they are, it is the seventh.
    const old = chats.map((item, i) => ({ ...item, updatedAt: -i }))
    show(projectsOf(7), old, { lastRoute: 'chat/c7' })
    await projectList()

    expect(rowNames()).toEqual([
      ...['Project 1', 'Project 2', 'Project 3', 'Project 4', 'Project 5'],
      ...['Project 7', 'Chat 7']
    ])
    expect(within(section()).getByTitle('Chat 7')).toHaveAttribute('aria-current', 'page')
    expect(within(section()).getByRole('button', { name: 'Show 1 more' })).toBeInTheDocument()

    fireEvent.click(chevron('Project 7'))
    expect(rowNames().slice(5)).toEqual([
      ...['Project 7', 'Chat 1', 'Chat 2', 'Chat 3', 'Chat 4', 'Chat 5', 'Chat 7']
    ])
    expect(within(section()).getByRole('button', { name: '1 more chat of Project 7' })).toBeInTheDocument()
  })

  it('takes a chat that core moved, and lets it go', async () => {
    const rendered = show([project('p1', 'Taxes')], [chat('c1', 'Standard deduction')], {
      storage: { 'chat.projects.open': '["p1"]' }
    })
    await projectList()
    expect(rowNames()).toEqual(['Taxes'])
    const moved = (seq: number, projectId: string): Event =>
      ({ type: 'chat.project', stream: 'chat:c1', seq, v: 1, time: 0, data: { projectId } }) as Event

    await push(rendered, moved(2, 'p1'))
    await waitFor(() => expect(rowNames()).toEqual(['Taxes', 'Standard deduction']))
    expect(screen.queryByRole('list', { name: 'Today' })).not.toBeInTheDocument()
    expect(screen.queryByText('No chats yet')).not.toBeInTheDocument()

    await push(rendered, moved(3, ''))
    await waitFor(() => expect(rowNames()).toEqual(['Taxes']))
    expect(within(screen.getByRole('list', { name: 'Today' })).getByTitle('Standard deduction')).toBeVisible()
  })

  it('gives the focus of a chat pinned out of a project to the chat after it', async () => {
    const rendered = show([project('p1', 'Taxes')], chatsOf(2), {
      storage: { 'chat.projects.open': '["p1"]' }
    })
    await projectList()
    rendered.coreHttp.respond('PATCH', '/api/chats/c1', () => ({
      body: { seq: 1, chat: chat('c1', 'Chat 1') }
    }))
    const actions = within(section()).getByRole('button', { name: 'Actions for Chat 1' })
    actions.focus()
    fireEvent.click(actions)
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Pin' }))
    await waitFor(() => expect(coreWrites(rendered.coreHttp)).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    await push(rendered, {
      type: 'chat.pinned',
      stream: 'chat:c1',
      seq: 2,
      v: 1,
      time: now,
      data: { pinned: true }
    } as Event)

    await waitFor(() => expect(within(section()).getByTitle('Chat 2')).toHaveFocus())
    expect(within(screen.getByRole('list', { name: 'Pinned' })).getByTitle('Chat 1')).toBeInTheDocument()
  })

  it('is hidden while searching', async () => {
    show([project('p1', 'Taxes')])
    await projectList()
    const search = screen.getByRole('button', { name: 'Search chats' })

    fireEvent.click(search)
    expect(screen.queryByRole('region', { name: 'Projects' })).not.toBeInTheDocument()

    fireEvent.click(search)
    expect(await projectList()).toBeInTheDocument()
  })

  it('says that the projects could not be loaded, and shows every chat in its group', async () => {
    show(null, [chat('c1', 'Standard deduction', { projectId: 'p1' })])

    expect(await within(section()).findByText("Projects couldn't be loaded")).toBeInTheDocument()
    expect(
      within(await screen.findByRole('list', { name: 'Today' })).getByTitle('Standard deduction')
    ).toBeVisible()
  })

  it('shows the projects when only the chats could not be loaded', async () => {
    show([project('p1', 'Taxes')], null)

    expect(await projectList()).toBeInTheDocument()
    expect(rowNames()).toEqual(['Taxes'])
    expect(screen.getByText("Chats couldn't be loaded")).toBeInTheDocument()
  })
})

describe('NewProjectDialog', () => {
  async function openDialog(): Promise<{ dialog: HTMLElement; field: HTMLElement; create: HTMLElement }> {
    fireEvent.click(within(section()).getByRole('button', { name: 'New project' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    return {
      dialog,
      field: within(dialog).getByRole('textbox', { name: 'Name' }),
      create: within(dialog).getByRole('button', { name: 'Create' })
    }
  }

  it('makes a project with the trimmed name, closes, and opens its page', async () => {
    const rendered = show([])
    const made = project('p1', 'Kitchen', now)
    rendered.coreHttp.respond('POST', '/api/projects', () => {
      rendered.coreHttp.answer('/api/projects', { seq: 2, projects: [made] })
      return { status: 201, body: { seq: 2, project: made } }
    })
    const { field, create } = await openDialog()
    await waitFor(() => expect(field).toHaveFocus())
    expect(create).toBeDisabled()
    fireEvent.change(field, { target: { value: '   ' } })
    expect(create).toBeDisabled()

    fireEvent.change(field, { target: { value: '  Kitchen ' } })
    fireEvent.click(create)
    expect(create).toBeDisabled()

    await waitFor(() => expect(path(rendered)).toBe('chat/project/p1'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(coreWrites(rendered.coreHttp)).toEqual([
      { method: 'POST', path: '/api/projects', body: { name: 'Kitchen' } }
    ])
    expect(await screen.findByRole('heading', { level: 1, name: 'Kitchen' })).toBeInTheDocument()
    expect(within(section()).getByRole('button', { name: 'Kitchen' })).toHaveAttribute('aria-current', 'page')
  })

  it('says that a name is in use until it is changed, and stays open', async () => {
    const rendered = show([project('p1', 'Kitchen')])
    rendered.coreHttp.respond('POST', '/api/projects', () => ({
      status: 409,
      body: { error: 'project_exists', message: 'a project has this name' }
    }))
    const { dialog, field, create } = await openDialog()
    fireEvent.change(field, { target: { value: 'kitchen' } })

    fireEvent.click(create)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'There is already a project with this name.'
    )
    expect(field).toHaveAccessibleDescription('There is already a project with this name.')
    expect(field).toHaveFocus()
    expect(path(rendered)).toBe('chat')

    fireEvent.change(field, { target: { value: 'kitchen 2' } })
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
    expect(create).toBeEnabled()
  })

  it("shows core's own words for another failure, and starts anew the next time", async () => {
    const rendered = show([])
    rendered.coreHttp.respond('POST', '/api/projects', () => ({
      status: 500,
      body: { error: 'internal', message: 'the disk is full' }
    }))
    const { dialog, field, create } = await openDialog()
    fireEvent.change(field, { target: { value: 'Kitchen' } })
    fireEvent.click(create)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('the disk is full')

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(path(rendered)).toBe('chat')

    const again = await openDialog()
    expect(again.field).toHaveValue('')
    expect(within(again.dialog).queryByRole('alert')).not.toBeInTheDocument()
  })
})
