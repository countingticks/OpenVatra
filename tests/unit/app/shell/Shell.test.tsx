import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Shell } from '@app/shell/Shell'
import type { Route } from '@app/store/route'
import { navigated, selectRoute } from '@app/store/uiSlice'
import { coreWrites } from '../../fakeCoreHttp'
import { renderWithStore } from '../../renderWithStore'
import { showHint } from '../../showHint'

const sidebar = (): HTMLElement => screen.getByRole('navigation', { name: 'Main' })
const row = (name: string): HTMLElement => within(sidebar()).getByRole('button', { name })

describe('Shell', () => {
  it('shows the rows New chat, Search and New project in order', () => {
    renderWithStore(<Shell />)

    const names = within(sidebar())
      .getAllByRole('button')
      .map((button) => button.textContent)
    expect(names).toEqual(['New chat', 'Search', 'New project'])
  })

  it.each([
    ['New chat', 'New chatCtrl+N'],
    ['Search', 'SearchCtrl+K']
  ])('hints %s with its shortcut instead of a native title', async (name, hint) => {
    renderWithStore(<Shell />)

    expect(row(name)).not.toHaveAttribute('title')
    expect(await showHint(row(name))).toHaveTextContent(hint)
  })

  it('announces each shortcut to assistive technology', () => {
    renderWithStore(<Shell />)

    expect(row('New chat')).toHaveAttribute('aria-keyshortcuts', 'Control+N')
    expect(row('Search')).toHaveAttribute('aria-keyshortcuts', 'Control+K')
  })

  it('opens on a new chat the first time', () => {
    renderWithStore(<Shell />)

    expect(row('New chat')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByPlaceholderText('Ask anything…')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Ember, idle' })).toBeInTheDocument()
  })

  it.each<[string, Route, boolean]>([
    ['a new chat', { tab: 'chat' }, true],
    ['a new chat in a project', { tab: 'chat', projectId: 'p1', newChat: true }, true],
    ['a chat', { tab: 'chat', chatId: 'c1' }, false],
    ["a project's page", { tab: 'chat', projectId: 'p1' }, false],
    ['a temporary chat', { tab: 'chat', temporary: true }, false]
  ])('marks New chat only while a new chat is open: %s', (_place, route, current) => {
    const { store } = renderWithStore(<Shell />, { lastRoute: 'chat/c0' })

    act(() => {
      store.dispatch(navigated(route))
    })

    if (current) expect(row('New chat')).toHaveAttribute('aria-current', 'page')
    else expect(row('New chat')).not.toHaveAttribute('aria-current')
  })

  it('leaves a chat for a new one with the New chat row', () => {
    const { store } = renderWithStore(<Shell />, { lastRoute: 'chat/c1' })

    fireEvent.click(row('New chat'))

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat' })
    expect(row('New chat')).toHaveAttribute('aria-current', 'page')
  })

  it('opens the command palette with the Search row', async () => {
    renderWithStore(<Shell />)
    expect(row('Search')).toHaveAttribute('aria-haspopup', 'dialog')

    fireEvent.click(row('Search'))

    expect(await screen.findByRole('dialog', { name: 'Command palette' })).toBeInTheDocument()
  })

  it('makes a project with the New project row and opens a new chat in it', async () => {
    const { store, coreHttp } = renderWithStore(<Shell />)
    coreHttp.respond('POST', '/api/projects', () => ({
      status: 201,
      body: { seq: 1, project: { id: 'p9', name: 'Taxes' } }
    }))
    await screen.findByText(/^No chats yet$/)
    expect(row('New project')).toHaveAttribute('aria-haspopup', 'dialog')

    fireEvent.click(row('New project'))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Name' }), { target: { value: 'Taxes' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(selectRoute(store.getState())).toEqual({ tab: 'chat', projectId: 'p9', newChat: true })
    )
  })

  it('gives the focus back to the New project row when cancelled', async () => {
    renderWithStore(<Shell />)
    row('New project').focus()

    fireEvent.click(row('New project'))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(row('New project')).toHaveFocus())
  })

  it('leaves the route alone on Ctrl+2', () => {
    const { store } = renderWithStore(<Shell />, { lastRoute: 'chat/c1' })

    const notPrevented = fireEvent.keyDown(window, { key: '2', ctrlKey: true })

    expect(notPrevented).toBe(true)
    expect(selectRoute(store.getState())).toEqual({ tab: 'chat', chatId: 'c1' })
  })

  it('Ctrl+N opens a new chat', () => {
    const { store } = renderWithStore(<Shell />, { lastRoute: 'chat/c1' })

    fireEvent.keyDown(window, { key: 'n', ctrlKey: true })

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat' })
  })

  it('Ctrl+Shift+N opens a new temporary chat', () => {
    const { store } = renderWithStore(<Shell />, { lastRoute: 'chat/c1' })

    fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true })

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat', temporary: true })
  })

  it('Ctrl+Shift+N leaves a temporary chat with messages for a new one', async () => {
    const { store, coreHttp } = renderWithStore(<Shell />)
    coreHttp.respond('DELETE', '/api/chats/c1', () => ({ status: 204 }))
    // Core is reached by now.
    await screen.findByText(/^(No chats yet|Chats couldn.t be loaded)$/)
    act(() => {
      store.dispatch(navigated({ tab: 'chat', chatId: 'c1', temporary: true }))
    })

    fireEvent.keyDown(window, { key: 'N', ctrlKey: true, shiftKey: true })

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat', temporary: true })
    await waitFor(() =>
      expect(coreWrites(coreHttp)).toContainEqual(
        expect.objectContaining({ method: 'DELETE', path: '/api/chats/c1' })
      )
    )
  })

  it('remembers the opened chat in settings', async () => {
    const { store, saveSettings } = renderWithStore(<Shell />)

    act(() => {
      store.dispatch(navigated({ tab: 'chat', chatId: 'c1' }))
    })

    await vi.waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ lastRoute: 'chat/c1' }))
  })

  it('stops listening for shortcuts once it is gone', () => {
    const { store, unmount } = renderWithStore(<Shell />, { lastRoute: 'chat/c1' })

    unmount()
    fireEvent.keyDown(window, { key: 'n', ctrlKey: true })

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat', chatId: 'c1' })
  })

  it('has a labelled Settings row that opens the Settings dialog', async () => {
    renderWithStore(<Shell />)

    const row = screen.getByRole('button', { name: 'Settings' })
    expect(row).toHaveTextContent('Settings')
    expect(row).not.toHaveAttribute('title')
    expect(await showHint(row)).toHaveTextContent('SettingsCtrl+,')
    expect(row).toHaveAttribute('aria-keyshortcuts', 'Control+Comma')
    expect(row).toHaveAttribute('aria-haspopup', 'dialog')

    fireEvent.click(row)

    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
  })
})
