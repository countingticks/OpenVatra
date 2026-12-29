import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Transcript } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { settingsOpened } from '@app/store/uiSlice'
import { defaultSettings } from '@shared/settings'
import { showMessage } from '@app/ui/messages'
import { useTopTaken } from '@app/ui/topTaken'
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

function Probe(): React.JSX.Element {
  return <output aria-label="find">{String(useTopTaken().find)}</output>
}

/** The app on a saved chat with a message. */
async function show(): Promise<ReturnType<typeof renderWithStore>> {
  const shown = renderWithStore(
    <>
      <Shell />
      <Probe />
    </>,
    { lastRoute: 'chat/c1' },
    { models: [tiny] }
  )
  shown.coreHttp.answer('/api/chats/c1', {
    seq: 0,
    chat: { id: 'c1', title: 'c1', titleSource: 'auto', model: 'tiny', updatedAt: 0 }
  })
  shown.coreHttp.answer('/api/chats/c1/messages', transcript)
  await screen.findByText('When?')
  return shown
}

const settings = (): HTMLElement => screen.getByRole('dialog', { name: 'Settings' })

/** With Settings open, and the focus on its Close button. */
async function showSettings(): Promise<HTMLElement> {
  const { store } = await show()
  act(() => void store.dispatch(settingsOpened()))
  const close = within(await screen.findByRole('dialog', { name: 'Settings' })).getAllByRole('button')[0]
  await act(async () => {})
  act(() => close.focus())
  return close
}

const region = (): HTMLElement => screen.getByRole('status', { name: 'Messages' })
const say = (message: Parameters<typeof showMessage>[0]): void => act(() => showMessage(message))
/** False when the app took the key. */
const press = (key: string, init: object = {}): boolean =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key, ...init })

const usualWidth = window.innerWidth

beforeEach(() => {
  window.innerWidth = 1200
})

afterEach(() => {
  vi.useRealTimers()
  window.innerWidth = usualWidth
})

describe('messages in the app', () => {
  it('says the zoom when it changes, in one message, and nothing at the start', async () => {
    const { emitSettings } = await show()
    expect(region()).toBeEmptyDOMElement()

    emitSettings({ ...defaultSettings, lastRoute: 'chat/c1', zoomFactor: 1.1 })
    expect(within(region()).getByText('Zoom 110%')).toBeInTheDocument()
    emitSettings({ ...defaultSettings, lastRoute: 'chat/c1', zoomFactor: 1.25 })

    expect(region().querySelectorAll('p')).toHaveLength(1)
    expect(within(region()).getByText('Zoom 125%')).toBeInTheDocument()
  })

  it('over Settings only the newest shows; the other waits, with its time', async () => {
    await showSettings()
    vi.useFakeTimers()
    say({ text: 'first' })
    say({ text: 'second' })
    expect(within(region()).getByText('second')).toBeInTheDocument()
    expect(within(region()).queryByText('first')).toBeNull()

    act(() => vi.advanceTimersByTime(5100))
    expect(within(region()).queryByText('second')).toBeNull()
    expect(within(region()).getByText('first')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(4800))
    expect(within(region()).getByText('first')).toBeInTheDocument()
    act(() => vi.advanceTimersByTime(300))
    expect(region()).toBeEmptyDOMElement()
  })

  it('F6 goes to the action; Esc closes the message alone and gives the focus back to Settings', async () => {
    const before = await showSettings()
    say({ text: 'Chat saved', action: { label: 'Show in folder', run: vi.fn() } })

    expect(press('F6')).toBe(false)
    expect(screen.getByRole('button', { name: 'Show in folder' })).toHaveFocus()
    press('Escape')

    await waitFor(() => expect(region()).toBeEmptyDOMElement())
    expect(settings()).toBeInTheDocument()
    expect(before).toHaveFocus()
  })

  it('the action runs with the focus already back', async () => {
    const before = await showSettings()
    let focused: Element | null = null
    const run = vi.fn(() => (focused = document.activeElement))
    say({ text: 'Chat saved', action: { label: 'Show in folder', run } })

    press('F6')
    // What Enter does on a button; jsdom doesn't.
    fireEvent.click(document.activeElement as Element)

    expect(run).toHaveBeenCalledOnce()
    expect(focused).toBe(before)
    expect(settings()).toBeInTheDocument()
  })

  it('leaves F6 alone without a message, and Ctrl+F6 always', async () => {
    await show()
    const before = document.activeElement
    expect(press('F6')).toBe(true)

    say({ text: 'Done' })
    expect(press('F6', { ctrlKey: true })).toBe(true)
    expect(document.activeElement).toBe(before)
    press('F6')
    expect(screen.getByRole('button', { name: 'Close message' })).toHaveFocus()
  })

  it('with the side panel expanded it can still be used, and keeps the focus when the panel shrinks', async () => {
    await show()
    fireEvent.click(screen.getByRole('button', { name: 'Side panel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Expand side panel' }))
    say({ text: 'Done' })
    expect(screen.getByText('Done').closest('[inert]')).toBeNull()

    press('F6')
    const close = screen.getByRole('button', { name: 'Close message' })
    expect(close).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Shrink side panel' }))
    expect(screen.getByRole('button', { name: 'Expand side panel' })).toBeInTheDocument()
    expect(close).toBeInTheDocument()
    expect(close).toHaveFocus()
  })

  it('makes room for the find bar as long as it is open', async () => {
    await show()
    const find = (): string | null => screen.getByLabelText('find').textContent
    expect(find()).toBe('false')
    press('f', { ctrlKey: true })
    expect(find()).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Close find' }))
    expect(find()).toBe('false')
  })
})
