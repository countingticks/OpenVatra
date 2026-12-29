import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Transcript } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { navigated, settingsClosed, settingsOpened, wentBack } from '@app/store/uiSlice'
import { renderWithStore } from '../../renderWithStore'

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
  seq: 1,
  items: [{ kind: 'input', seq: 1, runId: 'r1', time: 0, text: 'When?', attachments: [] }],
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

/** The app on a saved chat with a message, with a place to go back to and one to go forward to. */
async function show(): Promise<ReturnType<typeof renderWithStore>> {
  const shown = renderWithStore(<Shell />, { lastRoute: 'chat/c2' }, { models: [tiny] })
  for (const id of ['c1', 'c2']) {
    shown.coreHttp.answer(`/api/chats/${id}`, {
      seq: 0,
      chat: { id, title: id, titleSource: 'auto', model: 'tiny', updatedAt: 0 }
    })
    shown.coreHttp.answer(`/api/chats/${id}/messages`, transcript)
  }
  await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
  act(() => {
    shown.store.dispatch(navigated({ tab: 'chat', chatId: 'c1' }))
    shown.store.dispatch(navigated({ tab: 'chat', chatId: 'c2' }))
    shown.store.dispatch(wentBack())
  })
  await screen.findByText('When?')
  return shown
}

async function showSettings(): Promise<ReturnType<typeof renderWithStore>> {
  const shown = await show()
  act(() => void shown.store.dispatch(settingsOpened()))
  await screen.findByRole('dialog', { name: 'Settings' })
  return shown
}

const press = (key: string, init: object = {}): void => {
  fireEvent.keyDown(document.body, { key, ...init })
}
const appMenu = (): HTMLElement | null => screen.queryByRole('menu', { hidden: true })

const usualWidth = window.innerWidth

beforeEach(() => {
  window.innerWidth = 1200
})

afterEach(() => {
  window.innerWidth = usualWidth
})

describe('shortcuts behind a dialog', () => {
  it.each([
    ['Ctrl+N', 'n', { ctrlKey: true }],
    ['Ctrl+Shift+N', 'N', { ctrlKey: true, shiftKey: true }],
    ['Alt+Left', 'ArrowLeft', { altKey: true }],
    ['Alt+Right', 'ArrowRight', { altKey: true }],
    ['Ctrl+B', 'b', { ctrlKey: true }]
  ])('%s leaves the app behind Settings as it was', async (_, key, init) => {
    const { store } = await showSettings()
    const before = store.getState().ui

    press(key, init)

    expect(store.getState().ui).toBe(before)
  })

  it('Ctrl+Shift+B opens no side panel', async () => {
    await showSettings()

    press('B', { ctrlKey: true, shiftKey: true })

    expect(screen.queryByRole('region', { name: 'Side panel', hidden: true })).toBeNull()
  })

  it('Ctrl+F opens no Find in chat', async () => {
    await showSettings()

    press('f', { ctrlKey: true })

    expect(screen.queryByRole('textbox', { name: 'Find in chat', hidden: true })).toBeNull()
  })

  it('Alt on its own opens no menu', async () => {
    await showSettings()

    press('Alt', { altKey: true })
    fireEvent.keyUp(document.body, { key: 'Alt' })

    expect(appMenu()).toBeNull()
  })

  it('Alt+F opens no menu', async () => {
    await showSettings()

    press('Alt', { altKey: true })
    press('f', { altKey: true })
    fireEvent.keyUp(document.body, { key: 'Alt' })

    expect(appMenu()).toBeNull()
  })

  it('leaves the route with the command palette open', async () => {
    const { store } = await show()
    press('k', { ctrlKey: true })
    await screen.findByRole('dialog')
    const before = store.getState().ui.route

    press('n', { ctrlKey: true })

    expect(store.getState().ui.route).toBe(before)
  })

  it('opens a new chat with the model popover open', async () => {
    const { store } = await show()
    fireEvent.click(await screen.findByRole('button', { name: /^Model: tiny,/ }))
    await screen.findByRole('dialog')

    press('n', { ctrlKey: true })

    expect(store.getState().ui.route).toEqual({ tab: 'chat' })
  })

  it('opens a new chat once Settings is closed', async () => {
    const { store } = await showSettings()

    act(() => void store.dispatch(settingsClosed()))
    press('n', { ctrlKey: true })

    expect(store.getState().ui.route).toEqual({ tab: 'chat' })
  })

  it('still closes the window and quits with Settings open', async () => {
    const { appWindow, quit } = await showSettings()

    press('w', { ctrlKey: true })
    press('q', { ctrlKey: true })

    expect(appWindow.close).toHaveBeenCalled()
    expect(quit).toHaveBeenCalled()
  })
})
