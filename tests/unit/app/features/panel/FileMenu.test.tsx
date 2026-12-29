import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Source } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { fileShown, tabSelected } from '@app/features/panel/panelSlice'
import { Shell } from '@app/shell/Shell'
import type { OptionalMember } from '../../../fakePlatform'
import { renderWithStore } from '../../../renderWithStore'

const chat = 'c1'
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
const pathOf = (name: string): string => `C:\\Users\\ana\\${name}`

type Shown = ReturnType<typeof renderWithStore>

const openFile = ({ store }: Shown, name: string): void => {
  const file = { id: name, name, pdf: false, opened: false }
  act(() => void store.dispatch(fileShown({ chat, file, place: null })))
}
const sourceIs = ({ coreHttp }: Shown, name: string, state: Source['state']): void =>
  coreHttp.answer(`/api/sources/${name}`, {
    id: name,
    name,
    state,
    path: state === 'moved' ? '' : pathOf(name)
  })

/** The app on a chat whose panel shows the file, once core has said where it is. */
async function show(
  name = 'tower.txt',
  state: Source['state'] = 'ok',
  omit: readonly OptionalMember[] = []
): Promise<Shown> {
  const shown = renderWithStore(<Shell />, { lastRoute: `chat/${chat}` }, { models: [tiny], omit })
  const item = { id: chat, title: 'Trip', titleSource: 'auto', model: 'tiny', updatedAt: 0, activeRun: null }
  shown.coreHttp.answer('/api/chats', { seq: 1, chats: [item] })
  shown.coreHttp.answer(`/api/chats/${chat}`, { seq: 1, chat: item })
  shown.coreHttp.answer(`/api/chats/${chat}/messages`, {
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
  })
  for (const file of [name, 'other.txt']) {
    shown.coreHttp.respond('GET', `/api/attachments/${file}/content`, () => ({ body: 'The tower' }))
    sourceIs(shown, file, state)
  }
  await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
  openFile(shown, name)
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue(
      state === 'moved' ? name : pathOf(name)
    )
  )
  return shown
}

const more = (): HTMLElement => screen.getByRole('button', { name: 'More' })
const openMenu = async (): Promise<HTMLElement> => {
  fireEvent.click(more())
  return screen.findByRole('menu')
}
const item = (name: string): HTMLElement => screen.getByRole('menuitem', { name })
const choose = async (name: string): Promise<void> => {
  await openMenu()
  fireEvent.click(item(name))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}

/** The menu from top to bottom, its lines as '-'. */
const rows = (menu: HTMLElement): string[] =>
  Array.from(menu.querySelectorAll('[role="menuitem"], [role="separator"]'), (row) =>
    row.getAttribute('role') === 'separator' ? '-' : (row.getAttribute('aria-label') ?? row.textContent)
  )

describe('the menu of a file in the panel', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const zoom = ['Zoom out', 'Zoom in']
  it.each<[string, string, Source['state'], OptionalMember[], string[]]>([
    [
      'a file that is where it was',
      'tower.txt',
      'ok',
      [],
      ['Copy path', 'Open file…', '-', 'Open in its own app', 'Show in folder', '-', ...zoom]
    ],
    ['a moved file', 'tower.txt', 'moved', [], ['Open file…', '-', ...zoom]],
    ['a changed file', 'tower.txt', 'changed', [], ['Copy path', 'Open file…', '-', ...zoom]],
    ['a script', 'run.py', 'ok', [], ['Copy path', 'Open file…', '-', 'Show in folder', '-', ...zoom]],
    ['a host without files', 'tower.txt', 'ok', ['files'], ['Copy path', '-', ...zoom]]
  ])('for %s has only what works', async (_name, name, state, omit, expected) => {
    await show(name, state, omit)

    expect(rows(await openMenu())).toEqual(expected)
  })

  it('opens the file and its folder by its id', async () => {
    const { platform } = await show()

    await choose('Open in its own app')
    expect(platform.files.openInOwnApp).toHaveBeenCalledExactlyOnceWith('tower.txt')
    await choose('Show in folder')
    expect(platform.files.showInFolder).toHaveBeenCalledExactlyOnceWith('tower.txt')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says so when that fails, and looks again where the file is, until the next action', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const shown = await show()
    const error = new Error('gone')
    shown.platform.files.openInOwnApp.mockImplementationOnce(() => {
      sourceIs(shown, 'tower.txt', 'changed')
      return Promise.reject(error)
    })

    await choose('Open in its own app')

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open this file.")
    expect(logged).toHaveBeenCalledWith(expect.any(String), error)
    const menu = await openMenu()
    await waitFor(() => expect(rows(menu)).toEqual(['Copy path', 'Open file…', '-', ...zoom]))
    fireEvent.click(item('Zoom in'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each([
    ['another place of the file', (shown: Shown) => openFile(shown, 'tower.txt')],
    ['another tab', (shown: Shown) => openFile(shown, 'other.txt')]
  ])('drops the message for %s', async (_name, go) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const shown = await show()
    shown.platform.files.showInFolder.mockRejectedValueOnce(new Error('gone'))
    await choose('Show in folder')
    await screen.findByRole('alert')

    go(shown)
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => void shown.store.dispatch(tabSelected({ chat, key: 'tower.txt' })))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Copy path copies it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await show()

    await choose('Copy path')

    expect(writeText).toHaveBeenCalledExactlyOnceWith(pathOf('tower.txt'))
  })

  it('says when the path could not be copied, and nothing about the file', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await show()

    await choose('Copy path')

    const messages = within(screen.getByRole('status', { name: 'Messages' }))
    expect(await messages.findByRole('alert')).toHaveTextContent("Couldn't copy")
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('zooms by steps to both ends with the menu open, each tab on its own', async () => {
    const shown = await show()
    const menu = await openMenu()
    const value = (): string | null => within(menu).getByRole('status').textContent
    const press = (name: string, times: number): void => {
      for (let i = 0; i < times; i++) fireEvent.click(item(name))
    }
    expect(value()).toBe('100%')

    press('Zoom out', 1)
    expect(value()).toBe('75%')
    press('Zoom out', 3)
    expect(value()).toBe('50%')
    expect(item('Zoom out')).toHaveAttribute('aria-disabled', 'true')
    expect(item('Zoom in')).toHaveAttribute('aria-disabled', 'false')

    press('Zoom in', 12)
    expect(value()).toBe('300%')
    expect(item('Zoom in')).toHaveAttribute('aria-disabled', 'true')
    expect(menu).toBeInTheDocument()

    fireEvent.keyDown(item('Zoom in'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    openFile(shown, 'other.txt')
    expect(within(await openMenu()).getByRole('status')).toHaveTextContent('100%')
    fireEvent.keyDown(item('Zoom in'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    act(() => void shown.store.dispatch(tabSelected({ chat, key: 'tower.txt' })))
    expect(within(await openMenu()).getByRole('status')).toHaveTextContent('300%')
  })

  it('Esc closes the menu and not the panel, and the focus goes back to More', async () => {
    await show()
    act(() => more().focus())
    const menu = await openMenu()
    await waitFor(() => expect(menu).toContainElement(document.activeElement as HTMLElement))

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(screen.getByRole('region', { name: 'Side panel' })).toBeInTheDocument()
    await waitFor(() => expect(more()).toHaveFocus())
  })
})
