import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { renderWithStore } from '../../renderWithStore'
import { showHint } from '../../showHint'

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

const titleBar = (): HTMLElement => screen.getByRole('banner')
const windowButton = (name: string): HTMLElement => within(titleBar()).getByRole('button', { name })

describe('title bar', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('has the menu, the sidebar toggle, back, forward, the side panel and the three window buttons', () => {
    renderWithStore(<Shell />)

    const names = within(titleBar())
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'))
    expect(names).toEqual([
      'Menu',
      'Sidebar',
      'Back',
      'Forward',
      'Side panel',
      'Minimize',
      'Maximize',
      'Close'
    ])
  })

  it('has no expand button while the side panel is open: that is in the panel', async () => {
    renderWithStore(<Shell />, {}, { models: [tiny] })
    fireEvent.click(await screen.findByRole('button', { name: 'Side panel' }))

    expect(screen.getByRole('button', { name: 'Expand side panel' })).toBeInTheDocument()
    expect(within(titleBar()).queryByRole('button', { name: /(Expand|Shrink) side panel/ })).toBeNull()
  })

  it('shows styled hints, not native titles', async () => {
    renderWithStore(<Shell />)

    for (const button of within(titleBar()).getAllByRole('button')) {
      expect(button).not.toHaveAttribute('title')
    }
    expect(await showHint(windowButton('Sidebar'))).toHaveTextContent('Close sidebarCtrl+B')
  })

  it('names the window button in its hint', async () => {
    renderWithStore(<Shell />)

    expect(await showHint(windowButton('Minimize'))).toHaveTextContent('Minimize')
  })

  it('sends each window button to main', () => {
    const { appWindow } = renderWithStore(<Shell />)

    fireEvent.click(windowButton('Minimize'))
    fireEvent.click(windowButton('Maximize'))
    fireEvent.click(windowButton('Close'))

    expect(appWindow.minimize).toHaveBeenCalledOnce()
    expect(appWindow.toggleMaximize).toHaveBeenCalledOnce()
    expect(appWindow.close).toHaveBeenCalledOnce()
  })

  it.each([
    ['Minimize', 'minimize'],
    ['Maximize', 'toggleMaximize'],
    ['Close', 'close']
  ] as const)('says when %s did not work', async (name, call) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { appWindow } = renderWithStore(<Shell />)
    appWindow[call].mockRejectedValue(new Error('no window'))

    fireEvent.click(windowButton(name))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "That didn't work. The log file has the details."
    )
  })

  it('shows Restore when the window opens maximized', async () => {
    renderWithStore(<Shell />, {}, { maximized: true })

    expect(await within(titleBar()).findByRole('button', { name: 'Restore' })).toBeInTheDocument()
  })

  it('follows maximize changes it did not cause (double-click on the bar, Aero Snap)', () => {
    const { appWindow } = renderWithStore(<Shell />)

    appWindow.emitMaximized(true)
    expect(windowButton('Restore')).toBeInTheDocument()

    appWindow.emitMaximized(false)
    expect(windowButton('Maximize')).toBeInTheDocument()
  })

  it('stops listening to main once it is gone', () => {
    const { appWindow, unmount } = renderWithStore(<Shell />)
    expect(appWindow.listeners()).toBe(1)

    unmount()

    expect(appWindow.listeners()).toBe(0)
  })
})

describe('title bar on a host without a window', () => {
  it('has no Minimize, Maximize or Close buttons', () => {
    renderWithStore(<Shell />, {}, { omit: ['window'] })

    for (const name of ['Minimize', 'Maximize', 'Restore', 'Close']) {
      expect(within(titleBar()).queryByRole('button', { name })).toBeNull()
    }
  })
})
