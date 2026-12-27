import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelInfo } from '@app/core/types'
import { panelToggled, selectChatPanel } from '@app/features/panel/panelSlice'
import { Shell } from '@app/shell/Shell'
import type { OpenedFile } from '@shared/ipc'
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
const notes: OpenedFile = { id: 'o1', name: 'notes.txt', path: 'C:\\Users\\ana\\notes.txt' }
const list: OpenedFile = { id: 'o2', name: 'list.txt', path: 'C:\\Users\\ana\\list.txt' }

type Shown = ReturnType<typeof renderWithStore>

/** The app on a chat with an empty panel; `notes.txt` and `list.txt` are on the PC. */
async function show(omit: readonly OptionalMember[] = []): Promise<Shown> {
  const shown = renderWithStore(<Shell />, { lastRoute: `chat/${chat}` }, { models: [tiny], omit })
  const chats = [
    { id: chat, title: 'Trip' },
    { id: 'c2', title: 'Garden' }
  ].map((one) => ({ ...one, titleSource: 'auto', model: 'tiny', updatedAt: 0, activeRun: null }))
  shown.coreHttp.answer('/api/chats', { seq: 1, chats })
  for (const one of chats) {
    shown.coreHttp.answer(`/api/chats/${one.id}`, { seq: 1, chat: one })
    shown.coreHttp.answer(`/api/chats/${one.id}/messages`, {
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
  }
  for (const file of [notes, list]) {
    shown.coreHttp.answer(`/api/sources/${file.id}`, { ...file, state: 'ok' })
    contentIs(shown, file, `What ${file.name} says`)
  }
  await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
  act(() => void shown.store.dispatch(panelToggled({ chat })))
  return shown
}
const contentIs = ({ coreHttp }: Shown, { id }: OpenedFile, body: string): void =>
  coreHttp.respond('GET', `/api/sources/${id}/content`, () => ({ body }))

/** Windows' dialog, open until the test answers it. */
function dialog({ platform }: Shown): PromiseWithResolvers<OpenedFile | null> {
  const answer = Promise.withResolvers<OpenedFile | null>()
  platform.files.openFile.mockReturnValueOnce(answer.promise)
  return answer
}
const startButton = (): HTMLElement => screen.getByRole('button', { name: 'Open a file…' })
const chooseInMenu = async (): Promise<void> => {
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Open file…' }))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}
const names = ({ store }: Shown, of = chat): (string | undefined)[] =>
  selectChatPanel(store.getState(), of).tabs.map((tab) => tab.file?.name)

describe('Open file…', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('opens a file from the start page, then another from the menu', async () => {
    const shown = await show()
    shown.platform.files.openFile.mockResolvedValueOnce(notes).mockResolvedValueOnce(list)

    fireEvent.click(startButton())

    expect(await screen.findByText('What notes.txt says')).toBeInTheDocument()
    expect(names(shown)).toEqual(['notes.txt'])
    expect(screen.getByRole('tabpanel', { name: 'notes.txt' })).toHaveFocus()
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Address' })).toHaveValue(notes.path))

    await chooseInMenu()

    expect(await screen.findByText('What list.txt says')).toBeInTheDocument()
    expect(names(shown)).toEqual(['notes.txt', 'list.txt'])
    expect(selectChatPanel(shown.store.getState(), chat).tabs[1].file).toEqual({
      id: 'o2',
      name: 'list.txt',
      pdf: false,
      opened: true
    })
  })

  it('changes nothing when the dialog is cancelled', async () => {
    const shown = await show()
    const before = selectChatPanel(shown.store.getState(), chat)

    fireEvent.click(startButton())
    await act(async () => undefined)

    expect(shown.platform.files.openFile).toHaveBeenCalledOnce()
    expect(selectChatPanel(shown.store.getState(), chat)).toBe(before)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says why a file can’t be opened, until the next action', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const shown = await show()
    const refuse = (): void =>
      void shown.platform.files.openFile.mockRejectedValueOnce(
        new Error("Error invoking remote method 'files:open-file': Error: This file is too large.")
      )

    refuse()
    fireEvent.click(startButton())
    expect((await screen.findByRole('alert')).textContent).toBe('This file is too large.')

    shown.platform.files.openFile.mockResolvedValueOnce(notes)
    fireEvent.click(startButton())
    expect(screen.queryByRole('alert')).toBeNull()
    await screen.findByText('What notes.txt says')

    refuse()
    await chooseInMenu()
    expect((await screen.findByRole('alert')).textContent).toBe('This file is too large.')
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('opens the file in the chat it was asked for in, when another is shown by then', async () => {
    const shown = await show()
    const answer = dialog(shown)
    fireEvent.click(startButton())
    fireEvent.click(await screen.findByRole('button', { name: 'Garden' }))
    await waitFor(() => expect(shown.store.getState().ui.route).toMatchObject({ chatId: 'c2' }))

    await act(async () => answer.resolve(notes))

    expect(names(shown)).toEqual(['notes.txt'])
    expect(names(shown, 'c2')).toEqual([])
  })

  it('shows the new text on Reload, and says so when the file can’t be read any more', async () => {
    const shown = await show()
    shown.platform.files.openFile.mockResolvedValueOnce(notes)
    fireEvent.click(startButton())
    await screen.findByText('What notes.txt says')
    const reload = (): void => void fireEvent.click(screen.getByRole('button', { name: 'Reload' }))

    contentIs(shown, notes, 'What it says now')
    reload()
    expect(await screen.findByText('What it says now')).toBeInTheDocument()
    expect(screen.queryByText('What notes.txt says')).toBeNull()

    // Core started again: it knows no such id.
    shown.coreHttp.respond('GET', `/api/sources/${notes.id}/content`, () => ({
      status: 404,
      body: { error: 'attachment_not_found', message: 'gone' }
    }))
    reload()
    expect(await screen.findByText("Couldn't load this file.")).toBeInTheDocument()
  })

  it('asks once for a double click', async () => {
    const shown = await show()
    const answer = dialog(shown)

    fireEvent.click(startButton())
    fireEvent.click(startButton())
    expect(shown.platform.files.openFile).toHaveBeenCalledOnce()

    await act(async () => answer.resolve(null))
    fireEvent.click(startButton())
    expect(shown.platform.files.openFile).toHaveBeenCalledTimes(2)
  })

  it('is not there on a host without files', async () => {
    await show(['files'])
    expect(await screen.findByRole('region', { name: 'Side panel' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open a file…' })).toBeNull()
  })
})
