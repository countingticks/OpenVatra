import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Shell } from '@app/shell/Shell'
import type { Route } from '@app/store/route'
import { navigated, selectRoute } from '@app/store/uiSlice'
import { renderWithStore } from '../../renderWithStore'

const bar = (): HTMLElement => screen.getByRole('banner')
const back = (): HTMLElement => within(bar()).getByRole('button', { name: 'Back' })
const forward = (): HTMLElement => within(bar()).getByRole('button', { name: 'Forward' })
const here: Route = { tab: 'chat' }
const there: Route = { tab: 'chat', chatId: 'c1' }

/** Renders the shell on a new chat and moves to another chat. */
function moved(options?: Parameters<typeof renderWithStore>[2]): () => Route {
  const { store } = renderWithStore(<Shell />, {}, options)
  act(() => {
    store.dispatch(navigated(there))
  })
  return () => selectRoute(store.getState())
}

describe('back and forward', () => {
  it('sit after the sidebar toggle, dimmed while there is nowhere to go', () => {
    renderWithStore(<Shell />)

    const names = within(bar())
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label'))
    expect(names.slice(0, 4)).toEqual(['Menu', 'Sidebar', 'Back', 'Forward'])
    expect(back()).toBeDisabled()
    expect(forward()).toBeDisabled()
  })

  it('Back returns to where you came from, Forward goes there again', () => {
    const route = moved()

    fireEvent.click(back())
    expect(route()).toEqual(here)
    expect(forward()).toBeEnabled()

    fireEvent.click(forward())
    expect(route()).toEqual(there)
    expect(forward()).toBeDisabled()
  })

  it('Alt+← and Alt+→ do the same from anywhere', () => {
    const route = moved()

    fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true })
    expect(route()).toEqual(here)

    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true })
    expect(route()).toEqual(there)
  })

  it('a plain arrow key does not navigate', () => {
    const route = moved()

    fireEvent.keyDown(window, { key: 'ArrowLeft' })

    expect(route()).toEqual(there)
  })

  it('the menu Go → Back works too', async () => {
    const route = moved({ coreState: { status: 'starting' } })

    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    const root = await screen.findByRole('menu', { name: 'Menu' })
    fireEvent.click(within(root).getByRole('menuitem', { name: 'Go' }))
    const go = await screen.findByRole('menu', { name: 'Go' })
    fireEvent.click(within(go).getByRole('menuitem', { name: /Back/ }))

    await waitFor(() => expect(route()).toEqual(here))
  })
})
