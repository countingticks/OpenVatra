import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Transcript } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { navigated, tabSelected } from '@app/store/uiSlice'
import type { Settings } from '@shared/settings'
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
  seq: 0,
  items: [],
  runs: [],
  activeRun: null,
  context: { used: 0, size: 0, parts: { system: 0, messages: 0, messageCount: 0, search: 0, files: 0 } }
}

const usualWidth = window.innerWidth
const setWidth = (width: number): void => {
  window.innerWidth = width
  fireEvent(window, new Event('resize'))
}

/** The app with a chat model, on a new chat unless `saved` names another place. */
async function show(saved: Partial<Settings> = {}): Promise<ReturnType<typeof renderWithStore>> {
  const shown = renderWithStore(<Shell />, saved, { models: [tiny] })
  for (const id of ['c1', 'c2']) {
    shown.coreHttp.answer(`/api/chats/${id}`, {
      seq: 0,
      chat: { id, title: id, titleSource: 'auto', model: 'tiny', updatedAt: 0 }
    })
    shown.coreHttp.answer(`/api/chats/${id}/messages`, transcript)
  }
  await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
  return shown
}

const panel = (): HTMLElement | null => screen.queryByRole('region', { name: 'Side panel' })
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const toggle = (): HTMLElement => button('Side panel')
const press = (key: string, init: object = {}, on: Element | Window = window): void => {
  fireEvent.keyDown(on, { key, ...init })
}
const pressToggle = (): void =>
  press('B', { ctrlKey: true, shiftKey: true }, document.activeElement ?? document.body)
const edge = (): HTMLElement => screen.getByRole('separator', { name: 'Resize side panel' })
const edgeValues = (): (string | null)[] =>
  ['aria-valuenow', 'aria-valuemin', 'aria-valuemax'].map((name) => edge().getAttribute(name))
const focusInPanel = (): boolean => panel()?.contains(document.activeElement) ?? false
const main = (): HTMLElement => document.querySelector('main') as HTMLElement
const sidebar = (): HTMLElement => document.getElementById('sidebar') as HTMLElement

beforeEach(() => {
  window.innerWidth = 1200
})

afterEach(() => {
  window.innerWidth = usualWidth
})

describe('side panel', () => {
  it('opens and closes with its button; the focus goes in and back', async () => {
    await show()
    expect(panel()).toBeNull()
    expect(toggle()).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(toggle())
    expect(panel()).toBeInTheDocument()
    expect(toggle()).toHaveAttribute('aria-expanded', 'true')
    expect(focusInPanel()).toBe(true)

    fireEvent.click(toggle())
    expect(panel()).toBeNull()
    expect(toggle()).toHaveFocus()
  })

  it('opens and closes with Ctrl+Shift+B; the focus goes in and back', async () => {
    await show()
    const message = screen.getByRole('textbox', { name: 'Message' })
    act(() => message.focus())

    pressToggle()
    expect(panel()).toBeInTheDocument()
    expect(focusInPanel()).toBe(true)

    pressToggle()
    expect(panel()).toBeNull()
    expect(message).toHaveFocus()
  })

  it('leaves the focus where it is when it closes and the focus was elsewhere', async () => {
    await show()
    fireEvent.click(toggle())
    const message = screen.getByRole('textbox', { name: 'Message' })
    act(() => message.focus())

    pressToggle()

    expect(message).toHaveFocus()
  })

  it('expanded, takes the chat out of use; Esc shrinks it, a second Esc closes it', async () => {
    await show()
    fireEvent.click(toggle())

    fireEvent.click(button('Expand side panel'))
    expect(main()).toHaveAttribute('inert')
    expect(screen.queryByRole('separator', { name: 'Resize side panel' })).toBeNull()

    act(() =>
      screen.getByRole('region', { name: 'Side panel' }).querySelector<HTMLElement>('[tabindex="0"]')?.focus()
    )
    press('Escape', {}, document.activeElement!)
    expect(main()).not.toHaveAttribute('inert')
    expect(panel()).toBeInTheDocument()
    expect(button('Expand side panel')).toHaveFocus()

    act(() => edge().focus())
    press('Escape', {}, edge())
    expect(panel()).toBeNull()
    expect(toggle()).toHaveFocus()
  })

  it('Esc outside the panel leaves it open', async () => {
    await show()
    fireEvent.click(toggle())

    press('Escape', {}, screen.getByRole('textbox', { name: 'Message' }))

    expect(panel()).toBeInTheDocument()
  })

  it('in a window of 900px hides the sidebar without saving that, and closing brings it back', async () => {
    window.innerWidth = 900
    const { store, saveSettings } = await show()
    expect(sidebar()).toHaveAttribute('data-state', 'open')

    fireEvent.click(toggle())
    expect(sidebar()).toHaveAttribute('data-state', 'closed')
    expect(button('Sidebar')).toHaveAttribute('aria-expanded', 'false')
    expect(store.getState().ui.sidebarOpen).toBe(true)

    fireEvent.click(toggle())
    expect(sidebar()).toHaveAttribute('data-state', 'open')
    expect(saveSettings).not.toHaveBeenCalled()
  })

  it('follows the window: narrower hides the sidebar, wider brings it back', async () => {
    await show()
    fireEvent.click(toggle())
    expect(sidebar()).toHaveAttribute('data-state', 'open')

    setWidth(983)
    expect(sidebar()).toHaveAttribute('data-state', 'closed')
    setWidth(984)
    expect(sidebar()).toHaveAttribute('data-state', 'open')
  })

  it('in a window of 900px Ctrl+B closes it and shows the sidebar; its tabs stay (decision 206)', async () => {
    window.innerWidth = 900
    const { store } = await show()
    fireEvent.click(toggle())
    const tabs = store.getState().panel?.chats.new.tabs
    expect(tabs).toHaveLength(1)

    press('b', { ctrlKey: true })
    expect(panel()).toBeNull()
    expect(sidebar()).toHaveAttribute('data-state', 'open')
    expect(toggle()).toHaveFocus()

    fireEvent.click(toggle())
    expect(panel()).toBeInTheDocument()
    expect(store.getState().panel?.chats.new.tabs).toEqual(tabs)
  })

  it('in a window of 1200px shows beside the sidebar', async () => {
    await show()

    fireEvent.click(toggle())

    expect(panel()).toBeInTheDocument()
    expect(sidebar()).toHaveAttribute('data-state', 'open')
  })

  it('the arrows on its edge change the width by 16 and stop at the limits', async () => {
    await show()
    fireEvent.click(toggle())
    expect(edge()).toHaveAttribute('aria-orientation', 'vertical')
    expect(edgeValues()).toEqual(['488', '360', '576'])

    press('ArrowLeft', {}, edge())
    expect(edgeValues()[0]).toBe('504')
    press('ArrowRight', {}, edge())
    press('ArrowRight', {}, edge())
    expect(edgeValues()[0]).toBe('472')
    expect(panel()).toHaveStyle({ width: '472px' })

    for (let i = 0; i < 20; i++) press('ArrowLeft', {}, edge())
    expect(edgeValues()[0]).toBe('576')
    press('ArrowRight', {}, edge())
    expect(edgeValues()[0]).toBe('560')
    for (let i = 0; i < 20; i++) press('ArrowRight', {}, edge())
    expect(edgeValues()[0]).toBe('360')
  })

  it('hides with its buttons in another tab, and is open again back in Chat', async () => {
    const { store } = await show()
    fireEvent.click(toggle())

    act(() => void store.dispatch(tabSelected('code')))
    expect(panel()).toBeNull()
    expect(screen.queryByRole('button', { name: /side panel/i })).toBeNull()

    act(() => void store.dispatch(tabSelected('chat')))
    expect(panel()).toBeInTheDocument()
    expect(button('Expand side panel')).toBeInTheDocument()
  })

  it('belongs to the chat: each keeps its own', async () => {
    const { store } = await show({ lastRoute: 'chat/c1' })
    fireEvent.click(toggle())

    act(() => void store.dispatch(navigated({ tab: 'chat', chatId: 'c2' })))
    expect(panel()).toBeNull()

    act(() => void store.dispatch(navigated({ tab: 'chat', chatId: 'c1' })))
    expect(panel()).toBeInTheDocument()
  })

  it('is not there on the welcome page: no button, and the shortcut does nothing', async () => {
    const { store } = renderWithStore(<Shell />)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Side panel' })).toBeNull())

    pressToggle()

    expect(panel()).toBeNull()
    expect(store.getState().panel?.chats).toEqual({})
  })
})
