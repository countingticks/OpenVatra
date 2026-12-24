import { waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '@app/createApp'
import { coreEvent } from '@app/core/events'
import type { Event } from '@app/core/generated'
import {
  fileShown,
  newChatKey,
  pageMuted,
  pageOpened,
  pageShown,
  pageSized,
  panelMoved,
  selectChatPanel,
  tabClosed,
  zoomed
} from '@app/features/panel/panelSlice'
import { Shell } from '@app/shell/Shell'
import type { AppStore } from '@app/store/store'
import { navigated, routeReplaced, selectPaletteOpen, tabSelected } from '@app/store/uiSlice'
import { fakePlatform, type FakePlatform, type OptionalMember } from '../../../fakePlatform'
import { renderWithStore } from '../../../renderWithStore'

const a = 'https://a.test/'
const b = 'https://b.test/'
// Listener effects run after dispatch returns; one macrotask lets them finish.
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** The app's store on chat c1, without a UI. */
function app(omit: OptionalMember[] = []): { store: AppStore; browser: FakePlatform['browser'] } {
  const fake = fakePlatform({ omit })
  const store = createApp({ platform: fake.platform })
  store.dispatch(navigated({ tab: 'chat', chatId: 'c1' }))
  return { store, browser: fake.browser }
}
const open = (store: AppStore, chat: string, url: string | null, key?: string): void =>
  void store.dispatch(pageOpened({ chat, url, key }))
const deleted = (chatId: string): ReturnType<typeof coreEvent> =>
  coreEvent({ type: 'chat.deleted', stream: `chat:${chatId}`, v: 1, time: 0, data: { chatId } } as Event)
const addresses = (store: AppStore, chat: string): unknown[] =>
  selectChatPanel(store.getState(), chat).tabs.map(({ page }) => page?.opened)

const changed = (browser: FakePlatform['browser']): unknown[] => [
  browser.setMuted.mock.calls,
  browser.setZoom.mock.calls,
  browser.setViewport.mock.calls
]
const change = (store: AppStore, chat: string, key: string): void => {
  store.dispatch(pageMuted({ chat, key, muted: true }))
  store.dispatch(zoomed({ chat, key, zoom: 1.5 }))
  store.dispatch(pageSized({ chat, key, viewport: 'phone' }))
}

describe('the pages in main follow the tabs', () => {
  it('opens an address in the page of its tab, and nothing for an empty tab', async () => {
    const { store, browser } = app()

    open(store, 'c1', null)
    await settle()
    expect(browser.open).not.toHaveBeenCalled()

    open(store, 'c1', a, 'page-1')
    open(store, 'c1', b)
    open(store, 'c1', b, 'page-9')
    await settle()
    expect(browser.open.mock.calls).toEqual([
      [1, a],
      [2, b]
    ])
  })

  it('opens a shown passage in the reused tab, again for each click', async () => {
    const { store, browser } = app()
    const passage = `${a}#:~:text=one`
    open(store, 'c1', a)
    open(store, 'c1', b)

    store.dispatch(pageShown({ chat: 'c1', url: passage }))
    store.dispatch(pageShown({ chat: 'c1', url: passage }))
    await settle()

    expect(browser.open.mock.calls).toEqual([
      [1, a],
      [2, b],
      [1, passage],
      [1, passage]
    ])
  })

  it('closes the page of a closed tab, and all of a deleted chat', async () => {
    const { store, browser } = app()
    store.dispatch(
      fileShown({ chat: 'c1', file: { id: 'f', name: 'f.txt', pdf: false, opened: false }, place: null })
    )
    for (const url of [a, b, a]) open(store, 'c1', url)
    open(store, 'c2', b)

    store.dispatch(tabClosed({ chat: 'c1', key: 'page-3' }))
    await settle()
    expect(browser.close.mock.calls).toEqual([[3]])

    store.dispatch(deleted('c1'))
    await settle()
    expect(browser.close.mock.calls).toEqual([[3], [2], [4]])
  })

  it("only the shown chat's pages are heard, told once for each change", async () => {
    const { store, browser } = app()
    open(store, 'c1', a)
    open(store, 'c2', b)
    await settle()
    expect(browser.audible.mock.calls).toEqual([[[1]]])

    const heard = async (): Promise<unknown> => {
      await settle()
      const calls = browser.audible.mock.calls.map(([ids]) => ids)
      browser.audible.mockClear()
      return calls
    }
    await heard()
    store.dispatch(navigated({ tab: 'chat', chatId: 'c2' }))
    expect(await heard()).toEqual([[2]])
    store.dispatch(tabSelected('code'))
    expect(await heard()).toEqual([[]])
    store.dispatch(tabSelected('chat'))
    expect(await heard()).toEqual([[2]])

    // The same pages: another address, and what main says about them.
    open(store, 'c2', a, 'page-2')
    browser.emitState({
      tab: 2,
      url: a,
      title: 'A',
      loading: false,
      canGoBack: true,
      canGoForward: false,
      failure: null
    })
    expect(await heard()).toEqual([])
  })

  it("a new chat's page is neither closed nor silenced when the chat gets its id", async () => {
    const { store, browser } = app()
    store.dispatch(navigated({ tab: 'chat' }))
    open(store, newChatKey, a)
    await settle()

    store.dispatch(panelMoved({ to: 'c3' }))
    store.dispatch(routeReplaced({ tab: 'chat', chatId: 'c3' }))
    await settle()

    expect(browser.close).not.toHaveBeenCalled()
    expect(browser.audible.mock.calls).toEqual([[[1]]])
  })

  it('tells a page its new sound, zoom and viewport, each once, and nothing for a new tab', async () => {
    const { store, browser } = app()
    open(store, 'c1', a)
    open(store, 'c1', b)
    await settle()
    expect(changed(browser)).toEqual([[], [], []])

    change(store, 'c1', 'page-2')
    await settle()
    // The same values again, and what leaves them alone.
    change(store, 'c1', 'page-2')
    open(store, 'c1', a, 'page-2')
    await settle()

    expect(changed(browser)).toEqual([[[2, true]], [[2, 1.5]], [[2, 'phone']]])
  })

  it('tells nothing when a new chat gets its id', async () => {
    const { store, browser } = app()
    open(store, newChatKey, a)
    change(store, newChatKey, 'page-1')
    await settle()
    for (const call of [browser.setMuted, browser.setZoom, browser.setViewport]) call.mockClear()

    store.dispatch(panelMoved({ to: 'c3' }))
    await settle()

    expect(changed(browser)).toEqual([[], [], []])
  })

  it('logs a refused call without the address', async () => {
    const { store, browser } = app()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const calls = [browser.open, browser.close, browser.audible]
    for (const call of [...calls, browser.setMuted, browser.setZoom, browser.setViewport])
      call.mockRejectedValue(new Error('Unknown page'))

    open(store, 'c1', a)
    await settle()
    change(store, 'c1', 'page-1')
    await settle()
    store.dispatch(tabClosed({ chat: 'c1', key: 'page-1' }))
    await settle()

    const lines = logged.mock.calls.map((line) => line.join(' '))
    logged.mockRestore()
    expect(lines).toHaveLength(7)
    expect(lines.join()).not.toContain('a.test')
  })
})

describe("main's pushes", () => {
  it('a window a page opened becomes a tab in the chat of that page, not in the shown one', async () => {
    const { store, browser } = app()
    open(store, 'c2', a)

    browser.emitNewTab({ tab: 1, url: b })
    await settle()

    expect(addresses(store, 'c2')).toEqual([a, b])
    expect(addresses(store, 'c1')).toEqual([])
    expect(browser.open).toHaveBeenLastCalledWith(2, b)

    browser.emitNewTab({ tab: 9, url: b })
    expect(addresses(store, 'c1')).toEqual([])
    expect(addresses(store, 'c2')).toEqual([a, b])
  })

  it('Ctrl+K in a page opens and closes the command palette', async () => {
    const { store, platform } = renderWithStore(createElement(Shell))
    const press = (): void =>
      platform.browser.emitShortcut({ key: 'k', ctrl: true, shift: false, alt: false })

    press()
    await waitFor(() => expect(selectPaletteOpen(store.getState())).toBe(true))
    press()
    await waitFor(() => expect(selectPaletteOpen(store.getState())).toBe(false))
  })

  it('a host without web pages takes the same actions without a word', async () => {
    const { store } = app(['browser'])
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    open(store, 'c1', a)
    change(store, 'c1', 'page-1')
    store.dispatch(tabClosed({ chat: 'c1', key: 'page-1' }))
    await settle()

    expect(logged).not.toHaveBeenCalled()
    logged.mockRestore()
  })
})
