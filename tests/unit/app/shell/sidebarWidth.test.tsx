import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectItem } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { pageOpened } from '@app/features/panel/panelSlice'
import { Shell } from '@app/shell/Shell'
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
const project = (id: string, name: string, createdAt: number): ProjectItem => ({
  id,
  name,
  instructions: '',
  createdAt
})

const usualWidth = window.innerWidth
const setWidth = (width: number): void => {
  window.innerWidth = width
  fireEvent(window, new Event('resize'))
}

beforeEach(() => {
  window.innerWidth = 1200
})

afterEach(() => {
  vi.useRealTimers()
  window.innerWidth = usualWidth
})

/** The app with a chat model, on a chat. */
async function show(projects: ProjectItem[] = []): Promise<ReturnType<typeof renderWithStore>> {
  const shown = renderWithStore(<Shell />, { lastRoute: 'chat/c1' }, { models: [tiny] })
  shown.coreHttp.answer('/api/projects', { seq: 1, projects })
  shown.coreHttp.answer('/api/chats', { seq: 1, chats: [] })
  shown.coreHttp.answer('/api/chats/c1', {
    seq: 0,
    chat: { id: 'c1', title: 'c1', titleSource: 'auto', model: 'tiny', updatedAt: 0 }
  })
  shown.coreHttp.answer('/api/chats/c1/messages', {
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
  await waitFor(() => expect(shown.store.getState().coreConnection).not.toBeNull())
  await screen.findByRole('button', { name: 'Side panel' })
  return shown
}

const sidebar = (): HTMLElement => document.getElementById('sidebar') as HTMLElement
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const findEdge = (): HTMLElement | null => screen.queryByRole('separator', { name: 'Resize sidebar' })
const edge = (): HTMLElement => screen.getByRole('separator', { name: 'Resize sidebar' })
const edgeValues = (): (string | null)[] =>
  ['aria-valuenow', 'aria-valuemin', 'aria-valuemax'].map((name) => edge().getAttribute(name))
const press = (key: string): void => {
  fireEvent.keyDown(edge(), { key })
}
const pressCtrlB = (): void => {
  fireEvent.keyDown(window, { key: 'b', ctrlKey: true })
}
/** jsdom has no pointer capture. */
const grab = (x: number): HTMLElement => {
  const held = edge()
  held.setPointerCapture = () => undefined
  fireEvent.pointerDown(held, { button: 0, pointerId: 1, clientX: x, clientY: 200 })
  return held
}

describe("the sidebar's edge", () => {
  it('widens the sidebar with the arrows, up to 400, and keeps the width', async () => {
    const { platform } = await show()
    expect(edgeValues()).toEqual(['224', '200', '400'])

    press('ArrowRight')

    expect(edgeValues()[0]).toBe('240')
    expect(sidebar()).toHaveStyle({ width: '240px' })
    expect(platform.storage.values.get('sidebar.width')).toBe('240')

    for (let i = 0; i < 20; i++) press('ArrowRight')
    expect(edgeValues()[0]).toBe('400')
  })

  it('goes back to the usual width with a double-click, and forgets the stored one', async () => {
    const { platform } = await show()
    press('ArrowRight')

    fireEvent.doubleClick(edge())

    expect(edgeValues()[0]).toBe('224')
    expect(sidebar()).toHaveStyle({ width: '224px' })
    expect(platform.storage.values.has('sidebar.width')).toBe(false)
  })

  it('stops where an open side panel keeps its room', async () => {
    await show()
    act(() => setWidth(1000))

    fireEvent.click(button('Side panel'))

    expect(edgeValues()[2]).toBe('240')
  })

  it('is not there while the sidebar is closed or floating', async () => {
    await show()
    fireEvent.click(button('Sidebar'))
    expect(findEdge()).toBeNull()

    vi.useFakeTimers()
    fireEvent.mouseEnter(button('Sidebar'))
    act(() => {
      vi.advanceTimersByTime(300)
    })

    expect(sidebar()).toHaveAttribute('data-state', 'floating')
    expect(findEdge()).toBeNull()
  })

  it('is not there where the sidebar lies over the chat', async () => {
    await show()
    act(() => setWidth(600))

    pressCtrlB()

    expect(sidebar()).toHaveAttribute('data-state', 'open')
    expect(findEdge()).toBeNull()
  })

  it('covers a web page in the side panel while it is held', async () => {
    const { platform, store } = await show()
    act(() => void store.dispatch(pageOpened({ chat: 'c1', url: 'https://a.test/' })))
    const covers = (): boolean[] => platform.browser.cover.mock.calls.map(([on]) => on)
    expect(covers()).toEqual([])

    const held = grab(224)
    expect(covers()).toEqual([true])

    fireEvent.lostPointerCapture(held, { pointerId: 1 })
    expect(covers()).toEqual([true, false])
  })

  it('leaves the order of the projects as it was', async () => {
    const { platform } = await show([project('p1', 'Taxes', 2), project('p2', 'Kitchen', 1)])
    const headings = (): string[] =>
      within(screen.getByRole('navigation', { name: 'Chats' }))
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent)
    await waitFor(() => expect(headings()).toContain('Kitchen'))
    const before = headings()

    const held = grab(224)
    fireEvent.pointerMove(held, { pointerId: 1, clientX: 260, clientY: 320 })
    fireEvent.pointerUp(held, { pointerId: 1, clientX: 260, clientY: 320 })
    fireEvent.lostPointerCapture(held, { pointerId: 1 })

    expect(headings()).toEqual(before)
    expect(platform.storage.values.has('chat.projects.order')).toBe(false)
    expect(sidebar()).toHaveStyle({ width: '260px' })
  })
})
