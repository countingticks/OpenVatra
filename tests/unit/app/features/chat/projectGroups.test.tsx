import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
  createdAt: 0,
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
  context: {
    rev: 0,
    used: 0,
    size: 0,
    parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 },
    estimated: []
  }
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

const sidebarNav = (): HTMLElement => screen.getByRole('navigation', { name: 'Chats' })
/** The names of the headings, from the top. */
const headings = (): string[] =>
  within(sidebarNav())
    .queryAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent)
const settledNav = (): Promise<unknown> => waitFor(() => expect(headings()).not.toHaveLength(0))
const button = (name: string): HTMLElement => within(sidebarNav()).getByRole('button', { name })
/** A project's name in its heading: the fold button, or the text of one without chats. */
const nameIn = (name: string): HTMLElement => within(sidebarNav()).getByTitle(name)
const path = (rendered: Rendered): string => routePath(selectRoute(rendered.store.getState()))

async function push(rendered: Rendered, ...events: Event[]): Promise<void> {
  await waitFor(() => expect(rendered.coreHttp.openStreams()).toBeGreaterThan(0))
  act(() => events.forEach((data) => rendered.coreHttp.push({ data })))
}

describe('project groups', () => {
  it.each([0, 1, 6, 30])('draws all of %i projects, with nothing to show more of', async (count) => {
    show(projectsOf(count))
    await settledNav()

    expect(headings().filter((name) => name !== 'Chats')).toEqual(projectsOf(count).map(({ name }) => name))
    expect(within(sidebarNav()).queryByRole('button', { name: /^Show/ })).not.toBeInTheDocument()
  })

  it('stands the projects above the chats', async () => {
    show([project('p1', 'Taxes')], [chat('c1', 'Trip to Cluj')])
    await screen.findByTitle('Trip to Cluj')

    expect(headings()).toEqual(['Taxes', 'Chats'])
  })

  it('has nothing to fold in a project without chats', async () => {
    show([project('p1', 'Taxes')])
    await settledNav()

    expect(nameIn('Taxes')).not.toHaveAttribute('aria-expanded')
    expect(within(sidebarNav()).queryByRole('button', { name: 'Taxes' })).not.toBeInTheDocument()
  })

  it('starts a chat in the project from its +', async () => {
    const rendered = show([project('p1', 'Taxes')])
    await settledNav()

    fireEvent.click(button('New chat in Taxes'))

    expect(path(rendered)).toBe('chat/project/p1/new')
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Project: Taxes' })).toBeInTheDocument()
  })

  it('takes a chat that core moved, and lets it go', async () => {
    const rendered = show([project('p1', 'Taxes')], [chat('c1', 'Standard deduction')])
    await screen.findByRole('list', { name: 'Chats' })
    const moved = (seq: number, projectId: string): Event =>
      ({ type: 'chat.project', stream: 'chat:c1', seq, v: 1, time: 0, data: { projectId } }) as Event

    await push(rendered, moved(2, 'p1'))
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Taxes' })).getByTitle('Standard deduction')
      ).toBeInTheDocument()
    )
    expect(screen.queryByRole('list', { name: 'Chats' })).not.toBeInTheDocument()
    expect(screen.queryByText('No chats yet')).not.toBeInTheDocument()

    await push(rendered, moved(3, ''))
    await waitFor(() =>
      expect(
        within(screen.getByRole('list', { name: 'Chats' })).getByTitle('Standard deduction')
      ).toBeInTheDocument()
    )
    expect(screen.queryByRole('list', { name: 'Taxes' })).not.toBeInTheDocument()
  })

  it('gives the focus of a chat pinned out of a project to the chat after it', async () => {
    const rendered = show([project('p1', 'Taxes')], chatsOf(2))
    const list = await screen.findByRole('list', { name: 'Taxes' })
    rendered.coreHttp.respond('PATCH', '/api/chats/c1', () => ({
      body: { seq: 1, chat: chat('c1', 'Chat 1') }
    }))
    fireEvent.click(within(list).getByTitle('Chat 1'))
    const actions = await within(list).findByRole('button', { name: 'Actions for Chat 1' })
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

    await waitFor(() =>
      expect(within(screen.getByRole('list', { name: 'Taxes' })).getByTitle('Chat 2')).toHaveFocus()
    )
    expect(within(screen.getByRole('list', { name: 'Pinned' })).getByTitle('Chat 1')).toBeInTheDocument()
  })

  it('keeps the heading being renamed when another project gets a newer chat', async () => {
    const chats = [chat('c6', 'Sixth one', { projectId: 'p6', updatedAt: -1 })]
    const rendered = show(projectsOf(6), chats)
    await settledNav()
    const trigger = button('Actions for Project 5')
    trigger.focus()
    fireEvent.click(trigger)
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Rename' }))
    const field = await within(sidebarNav()).findByRole('textbox', { name: 'Project name' })
    await waitFor(() => expect(field).toHaveFocus())
    fireEvent.change(field, { target: { value: 'half typed' } })

    await push(rendered, {
      type: 'input.received',
      stream: 'run:r1',
      seq: 2,
      v: 1,
      time: now,
      data: { chatId: 'c6', requestId: 'q', text: 'Hi' }
    } as Event)
    await waitFor(() => expect(headings()[0]).toBe('Project 6'))

    expect(field).toBeInTheDocument()
    expect(field).toHaveValue('half typed')
    expect(field).toHaveFocus()
  })

  it('says that the projects could not be loaded, and shows every chat in Chats', async () => {
    const rendered = show(null, [chat('c1', 'Standard deduction', { projectId: 'p1' })])

    expect(await screen.findByText("Projects couldn't be loaded")).toBeInTheDocument()
    expect(
      within(screen.getByRole('list', { name: 'Chats' })).getByTitle('Standard deduction')
    ).toBeInTheDocument()

    rendered.coreHttp.answer('/api/projects', { seq: 1, projects: [project('p1', 'Taxes')] })
    fireEvent.click(button('Try again: projects'))

    await waitFor(() => expect(headings()).toContain('Taxes'))
    expect(screen.queryByText("Projects couldn't be loaded")).not.toBeInTheDocument()
  })

  it('shows the projects when only the chats could not be loaded', async () => {
    const rendered = show([project('p1', 'Taxes')], null)
    await settledNav()

    expect(headings()).toEqual(['Taxes', 'Chats'])
    expect(screen.getByText("Chats couldn't be loaded")).toBeInTheDocument()

    rendered.coreHttp.answer('/api/chats', { seq: 1, chats: [chat('c1', 'Loose')] })
    fireEvent.click(button('Try again: chats'))

    expect(await within(sidebarNav()).findByTitle('Loose')).toBeInTheDocument()
    expect(screen.queryByText("Chats couldn't be loaded")).not.toBeInTheDocument()
  })
})

describe('NewProjectDialog', () => {
  async function openDialog(): Promise<{ dialog: HTMLElement; field: HTMLElement; create: HTMLElement }> {
    const main = await screen.findByRole('navigation', { name: 'Main' })
    fireEvent.click(within(main).getByRole('button', { name: 'New project' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    return {
      dialog,
      field: within(dialog).getByRole('textbox', { name: 'Name' }),
      create: within(dialog).getByRole('button', { name: 'Create' })
    }
  }

  it('makes a project with the trimmed name, closes, and opens a new chat in it', async () => {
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

    await waitFor(() => expect(path(rendered)).toBe('chat/project/p1/new'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(coreWrites(rendered.coreHttp)).toEqual([
      { method: 'POST', path: '/api/projects', body: { name: 'Kitchen' } }
    ])
    expect(await screen.findByRole('button', { name: 'Project: Kitchen' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus())
    expect(nameIn('Kitchen')).toBeInTheDocument()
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

describe('project actions', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const openRowMenu = async (name: string): Promise<HTMLElement> => {
    await settledNav()
    const trigger = button(`Actions for ${name}`)
    trigger.focus()
    fireEvent.click(trigger)
    return screen.findByRole('menu')
  }
  const items = (menu: HTMLElement): (string | null)[] =>
    within(menu)
      .getAllByRole('menuitem')
      .map((item) => item.textContent)
  const deleted = (seq: number, projectId: string): Event =>
    ({ type: 'project.deleted', stream: 'system', seq, v: 1, time: 0, data: { projectId } }) as Event
  const chatDeleted = (seq: number, id: string): Event =>
    ({ type: 'chat.deleted', stream: `chat:${id}`, seq, v: 1, time: 0, data: { chatId: id } }) as Event
  const answerDelete = (rendered: Rendered, id: string): void =>
    rendered.coreHttp.respond('DELETE', `/api/projects/${id}`, () => ({ status: 204 }))
  async function askDelete(name: string): Promise<HTMLElement> {
    fireEvent.click(within(await openRowMenu(name)).getByRole('menuitem', { name: 'Delete' }))
    return screen.findByRole('dialog', { name: 'Delete project' })
  }
  const confirm = (dialog: HTMLElement): void => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  }

  it('offers Project settings, Rename and Delete from … and from a right-click of the heading', async () => {
    show([project('p1', 'Taxes')])
    const expected = ['Project settings', 'Rename', 'Delete']
    const menu = await openRowMenu('Taxes')
    expect(items(menu)).toEqual(expected)
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    fireEvent.contextMenu(nameIn('Taxes'))

    expect(items(await screen.findByRole('menu'))).toEqual(expected)
  })

  it('moves a project from its menu, keeps that order, and gives it up again', async () => {
    const newest = chat('c3', 'In the third', { projectId: 'p3', updatedAt: 1 })
    const { storage } = show(projectsOf(3), [newest]).platform
    const names = (): string[] => headings().filter((name) => name !== 'Chats')
    const pick = async (project: string, item: string): Promise<void> => {
      fireEvent.click(within(await openRowMenu(project)).getByRole('menuitem', { name: item }))
      await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())
    }
    const menu = await openRowMenu('Project 1')
    const start = names()
    expect(items(menu)).toEqual(['Move up', 'Move down', 'Project settings', 'Rename', 'Delete'])
    fireEvent.keyDown(menu, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

    await pick(start[2], 'Move up')

    await waitFor(() => expect(names()).toEqual([start[0], start[2], start[1]]))
    expect(button(`Actions for ${start[2]}`)).toHaveFocus()
    expect(JSON.parse(storage.get('chat.projects.order')!)).toHaveLength(3)

    const last = await openRowMenu(start[1])
    expect(within(last).getByRole('menuitem', { name: 'Move down' })).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(within(last).getByRole('menuitem', { name: 'Projects by last activity' }))

    await waitFor(() => expect(names()).toEqual(start))
    expect(storage.get('chat.projects.order')).toBeNull()
  })

  it('opens the page of a project from Project settings, and marks its heading', async () => {
    const rendered = show([project('p1', 'Taxes'), project('p2', 'Kitchen')])

    fireEvent.click(within(await openRowMenu('Taxes')).getByRole('menuitem', { name: 'Project settings' }))

    await waitFor(() => expect(path(rendered)).toBe('chat/project/p1'))
    expect(nameIn('Taxes')).toHaveAttribute('aria-current', 'page')
    expect(nameIn('Kitchen')).not.toHaveAttribute('aria-current')
  })

  const patches = (rendered: Rendered): unknown[] => coreWrites(rendered.coreHttp)
  const renamed = { method: 'PATCH', path: '/api/projects/p1', body: { name: 'Money' } }
  async function startRename(): Promise<{ rendered: Rendered; field: HTMLElement }> {
    const rendered = show([project('p1', 'Taxes'), project('p2', 'Kitchen')])
    rendered.coreHttp.respond('PATCH', '/api/projects/p1', () => {
      rendered.coreHttp.answer('/api/projects', {
        seq: 2,
        projects: [project('p1', 'Money'), project('p2', 'Kitchen')]
      })
      return { body: { seq: 2, project: project('p1', 'Money') } }
    })
    fireEvent.click(within(await openRowMenu('Taxes')).getByRole('menuitem', { name: 'Rename' }))
    const field = await within(sidebarNav()).findByRole('textbox', { name: 'Project name' })
    await waitFor(() => expect(field).toHaveFocus())
    return { rendered, field }
  }
  const fieldGone = (): Promise<unknown> =>
    waitFor(() =>
      expect(within(sidebarNav()).queryByRole('textbox', { name: 'Project name' })).not.toBeInTheDocument()
    )

  it('renames in the heading on Enter, and gives its … the focus', async () => {
    const { rendered, field } = await startRename()

    fireEvent.change(field, { target: { value: 'Money' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    await fieldGone()
    await waitFor(() => expect(button('Actions for Money')).toHaveFocus())
    expect(patches(rendered)).toEqual([renamed])
  })

  it('puts the old name back on Esc, and gives its … the focus', async () => {
    const { rendered, field } = await startRename()

    fireEvent.change(field, { target: { value: 'Money' } })
    fireEvent.keyDown(field, { key: 'Escape' })

    await fieldGone()
    await waitFor(() => expect(button('Actions for Taxes')).toHaveFocus())
    expect(patches(rendered)).toEqual([])
  })

  it('saves on leaving the field without taking the focus', async () => {
    const { rendered, field } = await startRename()
    const elsewhere = screen.getByRole('button', { name: 'Settings' })

    fireEvent.change(field, { target: { value: 'Money' } })
    elsewhere.focus()

    await fieldGone()
    await waitFor(() => expect(patches(rendered)).toEqual([renamed]))
    await waitFor(() => expect(button('Actions for Money')).toBeInTheDocument())
    expect(elsewhere).toHaveFocus()
  })

  it('keeps the field with a message on a name in use', async () => {
    const { rendered, field } = await startRename()

    fireEvent.change(field, { target: { value: 'kitchen' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    expect(within(sidebarNav()).getByRole('alert')).toHaveTextContent(
      'There is already a project with this name.'
    )
    expect(field).toHaveFocus()
    expect(patches(rendered)).toEqual([])
  })

  const full = { ...project('p1', 'Taxes'), instructions: 'Be brief' }
  const sevenChats = [
    ...chatsOf(5),
    chat('c6', 'Pinned one', { projectId: 'p1', pinnedAt: 1 }),
    chat('c7', 'Archived one', { projectId: 'p1', archivedAt: 1 }),
    chat('c8', 'Outside')
  ]
  const file = { id: 'f1', name: 'a.pdf', kind: 'text', mime: 'text/plain', size: 1, tokens: 1 }

  const refuse = (rendered: Rendered): void =>
    rendered.coreHttp.respond('PATCH', '/api/projects/p1', () => ({
      status: 409,
      body: { error: 'project_exists', message: 'a project has this name' }
    }))

  it("counts core's 409 as a name in use: the field stays with the message after Enter", async () => {
    const { rendered, field } = await startRename()
    refuse(rendered)

    fireEvent.change(field, { target: { value: 'Garden' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    expect(await within(sidebarNav()).findByRole('alert')).toHaveTextContent(
      'There is already a project with this name.'
    )
    expect(field).toHaveValue('Garden')
  })

  it('brings the old name back when core refuses on leaving the field', async () => {
    const { rendered, field } = await startRename()
    refuse(rendered)

    fireEvent.change(field, { target: { value: 'Garden' } })
    fireEvent.blur(field)

    await waitFor(() => expect(patches(rendered)).toHaveLength(1))
    await waitFor(() => expect(headings()).toContain('Taxes'))
    expect(headings()).not.toContain('Garden')
    expect(within(sidebarNav()).queryByRole('alert')).not.toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('There is already a project with this name.')
  })

  it('says that the name is in use when the field is only left', async () => {
    const { rendered, field } = await startRename()

    fireEvent.change(field, { target: { value: 'kitchen' } })
    fireEvent.blur(field)

    await fieldGone()
    expect(screen.getByRole('alert')).toHaveTextContent('There is already a project with this name.')
    expect(patches(rendered)).toEqual([])
  })

  it('says why a rename failed after Enter, and closes the field', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { rendered, field } = await startRename()
    rendered.coreHttp.respond('PATCH', '/api/projects/p1', () => ({ status: 500, body: failure }))

    fireEvent.change(field, { target: { value: 'Garden' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full')
    await fieldGone()
    expect(headings()).toContain('Taxes')
  })

  it('leads to a new chat when the project is deleted from the menu while its page is open', async () => {
    const rendered = show([project('p1', 'Taxes')], [], { lastRoute: 'chat/project/p1' })
    answerDelete(rendered, 'p1')

    confirm(await askDelete('Taxes'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await push(rendered, deleted(2, 'p1'))

    await waitFor(() => expect(path(rendered)).toBe('chat'))
  })

  it.each<[string, ProjectItem, ChatItem[], object[], string]>([
    [
      'all of it, pinned and archived chats counted',
      full,
      sevenChats,
      [file],
      'Its 7 chats, instructions and files are deleted too. '
    ],
    ['one chat', full, chatsOf(1), [file], 'Its chat, instructions and files are deleted too. '],
    ['one chat alone', project('p1', 'Taxes'), chatsOf(1), [], 'Its chat is deleted too. '],
    ['chats alone', project('p1', 'Taxes'), chatsOf(2), [], 'Its 2 chats are deleted too. '],
    ['no chats', full, [], [file], 'Its instructions and files are deleted too. '],
    ['files alone', project('p1', 'Taxes'), [], [file], 'Its files are deleted too. '],
    ['no files and no instructions', project('p1', 'Taxes'), [], [], '']
  ])('says what goes with it: %s', async (_, made, chats, files, sentence) => {
    const rendered = show([made], chats)
    rendered.coreHttp.answer('/api/projects/p1/files', { files, maxFiles: 50, maxTokens: 1 })
    await settledNav()

    const dialog = await askDelete('Taxes')

    await waitFor(() =>
      expect(dialog).toHaveAccessibleDescription(
        `Are you sure you want to delete “Taxes”? ${sentence}This can't be undone.`
      )
    )
  })

  it.each([
    ['the next heading', 'Project 2', 'Project 3'],
    ['the one before when it is the last', 'Project 3', 'Project 2']
  ])('gives the focus to %s after a delete', async (_, name, heir) => {
    const rendered = show(projectsOf(3))
    const id = `p${name.at(-1)}`
    answerDelete(rendered, id)

    confirm(await askDelete(name))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await push(rendered, deleted(2, id))

    await waitFor(() => expect(headings()).not.toContain(name))
    await waitFor(() => expect(button(`New chat in ${heir}`)).toHaveFocus())
  })

  it('gives the focus to Chats after the only project is deleted', async () => {
    const rendered = show([project('p1', 'Taxes')], [chat('c1', 'Outside')])
    answerDelete(rendered, 'p1')

    confirm(await askDelete('Taxes'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await push(rendered, deleted(2, 'p1'))

    await waitFor(() => expect(headings()).toEqual(['Chats']))
    await waitFor(() => expect(button('Chats')).toHaveFocus())
  })

  it('keeps the dialog open with core words when it fails, and has the button off while it runs', async () => {
    const rendered = show([project('p1', 'Taxes')])
    rendered.coreHttp.respond('DELETE', '/api/projects/p1', () => ({
      status: 500,
      body: { error: 'internal', message: 'the disk is full' }
    }))
    const dialog = await askDelete('Taxes')

    confirm(dialog)
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeDisabled()

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('the disk is full')
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(headings()).toContain('Taxes')
  })

  it('leaves another chat that is open', async () => {
    const rendered = show([project('p1', 'Taxes')], [chat('c1', 'Outside')], { lastRoute: 'chat/c1' })
    answerDelete(rendered, 'p1')

    confirm(await askDelete('Taxes'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await push(rendered, deleted(2, 'p1'))

    await waitFor(() => expect(headings()).not.toContain('Taxes'))
    expect(path(rendered)).toBe('chat/c1')
  })

  it('leads to a new chat when the chat that was open goes with it', async () => {
    const rendered = show([project('p1', 'Taxes')], chatsOf(1), { lastRoute: 'chat/c1' })
    answerDelete(rendered, 'p1')

    confirm(await askDelete('Taxes'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await push(rendered, chatDeleted(2, 'c1'), deleted(3, 'p1'))

    await waitFor(() => expect(path(rendered)).toBe('chat'))
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument()
  })
})

describe('the sort of a group', () => {
  const sortKey = 'chat.groups.sort'
  const taxes = project('p1', 'Taxes')
  // By last activity Banana, Cherry, Apple; by creation Cherry, Apple, Banana; by name Apple, Banana, Cherry.
  const fruit = (projectId?: string): ChatItem[] =>
    (
      [
        ['Banana', 1, 3],
        ['Cherry', 3, 2],
        ['Apple', 2, 1]
      ] as const
    ).map(([title, createdAt, age]) =>
      chat(`${projectId ?? 'loose'}-${title}`, title, {
        createdAt,
        updatedAt: now - (3 - age),
        ...(projectId === undefined ? {} : { projectId })
      })
    )
  const used = ['Banana', 'Cherry', 'Apple']
  const byName = ['Apple', 'Banana', 'Cherry']

  const rows = (group: string): string[] =>
    within(screen.getByRole('list', { name: group }))
      .getAllByRole('button', { name: (_, element) => element.hasAttribute('title') })
      .map((row) => row.getAttribute('title') ?? '')
  const lastSorts = (rendered: Rendered): unknown =>
    rendered.platform.storage.set.mock.calls.findLast(([key]) => key === sortKey)?.[1]
  const closed = (): Promise<unknown> =>
    waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument())

  function openMenu(group: string): HTMLElement {
    const trigger = button(`Actions for ${group}`)
    trigger.focus()
    fireEvent.click(trigger)
    return trigger
  }
  const choose = (name: string): void => {
    fireEvent.click(screen.getByRole('menuitemradio', { name }))
  }
  /** Through the submenu of a project's menu. */
  async function sortProject(group: string, name: string): Promise<HTMLElement> {
    const trigger = openMenu(group)
    const sub = await screen.findByRole('menuitem', { name: /^Sort by/ })
    sub.focus()
    fireEvent.keyDown(sub, { key: 'ArrowRight' })
    await screen.findByRole('menuitemradio', { name })
    choose(name)
    await closed()
    return trigger
  }
  /** Through the menu of Pinned, Chats or Archived, which has the choices at once. */
  async function sortGroup(group: string, name: string): Promise<HTMLElement> {
    const trigger = openMenu(group)
    await screen.findByRole('menu')
    choose(name)
    await closed()
    return trigger
  }

  it('orders by name from the submenu of a project and from the menu of Chats', async () => {
    const rendered = show([taxes], [...fruit('p1'), ...fruit()])
    await screen.findByRole('list', { name: 'Taxes' })
    expect(rows('Taxes')).toEqual(used)
    expect(rows('Chats')).toEqual(used)

    await sortProject('Taxes', 'Name')
    expect(rows('Taxes')).toEqual(byName)
    expect(rows('Chats')).toEqual(used)
    expect(lastSorts(rendered)).toBe('{"p1":"name"}')

    await sortProject('Taxes', 'Last activity')
    expect(rows('Taxes')).toEqual(used)
    expect(lastSorts(rendered)).toBeNull()

    await sortGroup('Chats', 'Name')
    expect(rows('Chats')).toEqual(byName)
    expect(lastSorts(rendered)).toBe('{"chats":"name"}')

    await sortGroup('Chats', 'Last activity')
    expect(rows('Chats')).toEqual(used)
    expect(lastSorts(rendered)).toBeNull()
  })

  it.each<[string, string[]]>([
    ['{"chats":"name"}', byName],
    ['["x"]', used],
    ['{"chats":"date"}', used]
  ])('starts from the stored %s', async (stored, expected) => {
    show([], fruit(), { storage: { [sortKey]: stored } })
    await screen.findByRole('list', { name: 'Chats' })

    expect(rows('Chats')).toEqual(expected)
  })

  it('draws the rows by creation otherwise than by last activity', async () => {
    show([], fruit())
    await screen.findByRole('list', { name: 'Chats' })
    expect(rows('Chats')).toEqual(used)

    await sortGroup('Chats', 'Created')

    expect(rows('Chats')).toEqual(['Cherry', 'Apple', 'Banana'])
  })

  it('shows the first five names of seven chats ordered by name', async () => {
    const chats = ['G', 'F', 'E', 'D', 'C', 'B', 'A'].map((title, i) =>
      chat(title, title, { projectId: 'p1', updatedAt: now - i })
    )
    show([taxes], chats)
    await screen.findByRole('list', { name: 'Taxes' })

    await sortProject('Taxes', 'Name')

    expect(rows('Taxes')).toEqual(['A', 'B', 'C', 'D', 'E'])
    expect(button('Show more chats of Taxes')).toBeInTheDocument()
  })

  it.each<[string, string, Partial<ChatItem>]>([
    ['Pinned', 'Date pinned', { pinnedAt: 1 }],
    ['Archived', 'Date archived', { archivedAt: 1 }]
  ])('offers %s %s first, checked, also on a right click', async (group, first, filed) => {
    show([], [chat('c1', 'Filed', filed)])
    await settledNav()
    const check = async (): Promise<HTMLElement> => {
      const menu = await screen.findByRole('menu')
      expect(menu).toHaveTextContent('Sort by')
      const items = within(menu).getAllByRole('menuitemradio')
      expect(items.map((item) => item.textContent)).toEqual([first, 'Last activity', 'Created', 'Name'])
      expect(items[0]).toHaveAttribute('aria-checked', 'true')
      return menu
    }
    openMenu(group)
    fireEvent.keyDown(await check(), { key: 'Escape' })
    await closed()

    fireEvent.contextMenu(nameIn(group))
    await check()
  })

  it('has no Sort by for a project without chats', async () => {
    show([taxes])
    await settledNav()

    openMenu('Taxes')
    const menu = await screen.findByRole('menu')

    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['Project settings', 'Rename', 'Delete'])
    expect(within(menu).getAllByRole('separator')).toHaveLength(1)
  })

  it('has no menu for Chats that could not be loaded', async () => {
    show([taxes], null)
    await settledNav()

    expect(screen.queryByRole('button', { name: 'Actions for Chats' })).not.toBeInTheDocument()
    fireEvent.contextMenu(within(sidebarNav()).getByTitle('Chats'))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it.each<[string, ProjectItem[] | null, string]>([
    ['drops the sort of a project that is gone, with the projects there', [], '{"chats":"name"}'],
    ['keeps it while the projects could not be loaded', null, '{"gone":"name","chats":"name"}']
  ])('%s', async (_, projects, expected) => {
    const rendered = show(projects, fruit(), { storage: { [sortKey]: '{"gone":"name"}' } })
    await screen.findByRole('list', { name: 'Chats' })

    await sortGroup('Chats', 'Name')

    expect(lastSorts(rendered)).toBe(expected)
  })

  it('gives its … the focus after a choice by click', async () => {
    show([taxes], [...fruit('p1'), ...fruit()])
    await screen.findByRole('list', { name: 'Taxes' })

    const chats = await sortGroup('Chats', 'Name')
    await waitFor(() => expect(chats).toHaveFocus())

    const trigger = openMenu('Taxes')
    fireEvent.click(await screen.findByRole('menuitem', { name: /^Sort by/ }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Name' }))
    await closed()
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('gives its … the focus after a choice by the keyboard', async () => {
    show([taxes], fruit('p1'))
    await screen.findByRole('list', { name: 'Taxes' })
    const trigger = openMenu('Taxes')
    const sub = await screen.findByRole('menuitem', { name: /^Sort by/ })
    sub.focus()
    fireEvent.keyDown(sub, { key: 'ArrowRight' })
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Last activity' })).toHaveFocus())
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Name' })).toHaveFocus())

    fireEvent.keyDown(document.activeElement!, { key: 'Enter' })

    await closed()
    await waitFor(() => expect(trigger).toHaveFocus())
    expect(rows('Taxes')).toEqual(byName)
  })

  it('gives its … the focus after a choice in the menu of a right click', async () => {
    show([], fruit())
    await screen.findByRole('list', { name: 'Chats' })

    fireEvent.contextMenu(nameIn('Chats'))
    await screen.findByRole('menu')
    choose('Name')
    await closed()

    await waitFor(() => expect(button('Actions for Chats')).toHaveFocus())
    expect(rows('Chats')).toEqual(byName)
  })
})
