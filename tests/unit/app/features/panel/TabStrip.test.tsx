import { act, fireEvent, screen, within } from '@testing-library/react'
import { createRef } from 'react'
import { Provider } from 'react-redux'
import { describe, expect, it } from 'vitest'
import { SidePanel } from '@app/features/panel'
import { fileShown, pageMuted, pageOpened, panelExpanded, tabAdded } from '@app/features/panel/panelSlice'
import { PlatformProvider } from '@app/platform/PlatformProvider'
import { sidebarToggled } from '@app/store/uiSlice'
import { renderWithStore } from '../../../renderWithStore'

const chat = 'c1'

/** The panel with a tab per name, the last one shown. */
function show(...names: string[]): ReturnType<typeof renderWithStore> {
  const shown = renderWithStore(
    <SidePanel
      chat={chat}
      toggle={createRef()}
      besideRing={false}
      sidebarWidth={224}
      sidebarResizing={false}
    />
  )
  act(() => {
    for (const name of names) {
      shown.store.dispatch(
        fileShown({ chat, file: { id: name, name, pdf: false, opened: false }, place: null })
      )
    }
  })
  return shown
}

const strip = (): HTMLElement => screen.getByRole('tablist', { name: 'Open in the side panel' })
const tabNames = (): (string | null)[] =>
  within(strip())
    .getAllByRole('tab')
    .map((tab) => tab.textContent)
const tab = (name: string): HTMLElement => screen.getByRole('tab', { name })
const selected = (): string | null => screen.getByRole('tab', { selected: true }).textContent
const press = (key: string): void => {
  fireEvent.keyDown(document.activeElement!, { key })
}

describe('the panel’s tabs', () => {
  it('are named by their file, with a close button that Tab skips', () => {
    show('a.txt', 'b.txt')

    expect(tabNames()).toEqual(['a.txt', 'b.txt'])
    expect(selected()).toBe('b.txt')
    expect(tab('a.txt')).toHaveAttribute('title', 'a.txt')
    expect([tab('a.txt').tabIndex, tab('b.txt').tabIndex]).toEqual([-1, 0])
    const close = screen.getByRole('button', { name: 'Close a.txt' })
    expect(close.tabIndex).toBe(-1)
    expect(tab('a.txt')).not.toContainElement(close)
    expect(screen.getByRole('tabpanel', { name: 'b.txt' })).toBeInTheDocument()
  })

  it.each<[string, { opened: string | null; url?: string; title?: string }, string]>([
    ['its title', { opened: 'https://a.test/x', url: 'https://a.test/x', title: 'Towers' }, 'Towers'],
    [
      'its host when the title is only its address',
      { opened: 'http://a.test/', url: 'http://a.test/x?q=1', title: 'a.test/x?q=1' },
      'a.test'
    ],
    ['the host asked for while there is no page', { opened: 'https://b.test:8443/x' }, 'b.test:8443'],
    ['New tab without an address', { opened: null }, 'New tab']
  ])('a web page is named by %s', (_case, { opened, url = '', title = '' }, name) => {
    const { store, platform } = show()
    act(() => {
      store.dispatch(pageOpened({ chat, url: opened }))
      platform.browser.emitState({
        tab: 1,
        url,
        title,
        loading: false,
        canGoBack: false,
        canGoForward: false,
        failure: null
      })
    })

    expect(tabNames()).toEqual([name])
    expect(screen.getByRole('button', { name: `Close ${name}` })).toBeInTheDocument()
  })

  it('a muted page has a mark, and is still named by its page', () => {
    const { store } = show()
    act(() => void store.dispatch(pageOpened({ chat, url: 'https://a.test/' })))
    const mute = (muted: boolean): void =>
      act(() => void store.dispatch(pageMuted({ chat, key: 'page-1', muted })))
    expect(screen.queryByRole('img', { name: 'Muted' })).toBeNull()

    mute(true)
    expect(screen.getByRole('img', { name: 'Muted' })).toBeInTheDocument()
    expect(tab('a.test')).not.toContainElement(screen.getByRole('img', { name: 'Muted' }))
    expect(tabNames()).toEqual(['a.test'])

    mute(false)
    expect(screen.queryByRole('img', { name: 'Muted' })).toBeNull()
  })

  it('+ adds a start page, once', () => {
    show('a.txt')

    fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
    expect(tabNames()).toEqual(['a.txt', 'New tab'])
    expect(selected()).toBe('New tab')
    expect(screen.getByRole('button', { name: 'Close New tab' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'New tab' }))
    expect(tabNames()).toEqual(['a.txt', 'New tab'])
  })

  it('a click selects a tab', () => {
    show('a.txt', 'b.txt')

    fireEvent.click(tab('a.txt'))

    expect(selected()).toBe('a.txt')
    expect(screen.getByRole('tabpanel', { name: 'a.txt' })).toBeInTheDocument()
  })

  it('Left and Right select the next one, round the ends, and take the focus along', () => {
    show('a.txt', 'b.txt', 'c.txt')
    act(() => tab('c.txt').focus())

    press('ArrowRight')
    expect(selected()).toBe('a.txt')
    expect(tab('a.txt')).toHaveFocus()

    press('ArrowLeft')
    expect(selected()).toBe('c.txt')
    press('ArrowLeft')
    expect(selected()).toBe('b.txt')
    expect(tab('b.txt')).toHaveFocus()
  })

  it('Delete closes a tab and focuses the one that takes over', () => {
    show('a.txt', 'b.txt', 'c.txt')
    fireEvent.click(tab('b.txt'))
    act(() => tab('b.txt').focus())

    press('Delete')
    expect(tabNames()).toEqual(['a.txt', 'c.txt'])
    expect(tab('c.txt')).toHaveFocus()

    press('Delete')
    expect(tab('a.txt')).toHaveFocus()
  })

  it('a middle click closes a tab, another button does not', () => {
    show('a.txt', 'b.txt')

    fireEvent(tab('a.txt'), new MouseEvent('auxclick', { bubbles: true, button: 2 }))
    expect(tabNames()).toEqual(['a.txt', 'b.txt'])

    fireEvent(tab('a.txt'), new MouseEvent('auxclick', { bubbles: true, button: 1 }))
    expect(tabNames()).toEqual(['b.txt'])
    expect(selected()).toBe('b.txt')
  })

  it('closing the last one closes the panel', () => {
    show('a.txt')

    fireEvent.click(screen.getByRole('button', { name: 'Close a.txt' }))

    expect(screen.queryByRole('region', { name: 'Side panel' })).toBeNull()
  })

  it('make room for the download ring only where they start beside the title bar’s buttons', () => {
    const shown = renderWithStore(
      <SidePanel chat={chat} toggle={createRef()} besideRing sidebarWidth={224} sidebarResizing={false} />
    )
    act(() => {
      shown.store.dispatch(
        fileShown({ chat, file: { id: 'a', name: 'a.txt', pdf: false, opened: false }, place: null })
      )
    })
    const row = (): Element => strip().closest('.h-10.shrink-0')!
    expect(row()).not.toHaveAttribute('data-beside-ring')

    act(() => {
      shown.store.dispatch(sidebarToggled())
      shown.store.dispatch(panelExpanded({ chat, expanded: true }))
    })
    expect(row()).toHaveAttribute('data-beside-ring')

    shown.rerender(
      <PlatformProvider platform={shown.platform.platform}>
        <Provider store={shown.store}>
          <SidePanel
            chat={chat}
            toggle={createRef()}
            besideRing={false}
            sidebarWidth={224}
            sidebarResizing={false}
          />
        </Provider>
      </PlatformProvider>
    )
    expect(row()).not.toHaveAttribute('data-beside-ring')
  })

  it('a start page has no toolbar', () => {
    const { store } = show('a.txt')
    expect(screen.getByRole('toolbar', { name: 'a.txt' })).toBeInTheDocument()

    act(() => void store.dispatch(tabAdded({ chat })))

    expect(screen.queryByRole('toolbar')).toBeNull()
  })
})
