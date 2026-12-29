import type { UnknownAction } from '@reduxjs/toolkit'
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '@app/createApp'
import { coreEvent } from '@app/core/events'
import type { Event } from '@app/core/generated'
import {
  fileShown,
  newChatKey,
  pageChanged,
  pageMuted,
  pageOpened,
  pageShown,
  pageSized,
  panelClosed,
  panelExpanded,
  panelMoved,
  panelResized,
  panelSlice,
  panelToggled,
  projectPanelKey,
  selectChatPanel,
  selectShownChat,
  stepped,
  tabAdded,
  tabClosed,
  tabSelected,
  zoomed,
  zoomStepsOf,
  type ChatPanel,
  type PanelFile,
  type PanelPlace,
  type PanelTab
} from '@app/features/panel/panelSlice'
import type { Route } from '@app/store/route'
import type { AppStore } from '@app/store/store'
import { navigated, selectSidebarOpen, sidebarToggled, sidebarYieldsSet } from '@app/store/uiSlice'
import { useMessages } from '@app/ui/messages'
import type { PageState } from '@shared/browser'
import { fakePlatform, type FakePlatform } from '../../../fakePlatform'

const chat = 'c1'
const file = (id: string): PanelFile => ({ id, name: `${id}.txt`, pdf: false, opened: false })
const show = (id: string, place: PanelPlace | null = null): UnknownAction =>
  fileShown({ chat, file: file(id), place })
const place = (at: number): PanelPlace => ({ at, len: 5 })

/** The chat's panel after these actions. */
const after = (...actions: UnknownAction[]): ChatPanel =>
  actions.reduce(panelSlice.reducer, panelSlice.getInitialState()).chats[chat]
const names = (panel: ChatPanel): string[] => panel.tabs.map((tab) => tab.file?.name ?? 'start page')
const active = (panel: ChatPanel): PanelTab | undefined => panel.tabs.find((tab) => tab.key === panel.active)
const activeName = (panel: ChatPanel): string | undefined => active(panel)?.file?.name
const places = (panel: ChatPanel): unknown[] => active(panel)?.steps.map((step) => step.place?.at) ?? []

describe('showing a file', () => {
  it('opens the panel with a tab for it', () => {
    const panel = after(show('a', place(1)))

    expect(panel).toMatchObject({ open: true, expanded: false })
    expect(names(panel)).toEqual(['a.txt'])
    expect(active(panel)).toMatchObject({ file: file('a'), steps: [{ place: place(1) }], step: 0 })
  })

  it('reuses the tab of a file that is open', () => {
    const panel = after(show('a'), show('b'), show('a'))

    expect(names(panel)).toEqual(['a.txt', 'b.txt'])
    expect(activeName(panel)).toBe('a.txt')
  })

  it('takes the place of an active start page', () => {
    const panel = after(show('a'), tabAdded({ chat }), show('b'))

    expect(names(panel)).toEqual(['a.txt', 'b.txt'])
    expect(activeName(panel)).toBe('b.txt')
  })

  it('adds a last tab when the start page is not the active one', () => {
    const first = after(show('a'))
    const panel = after(
      show('a'),
      tabAdded({ chat }),
      tabSelected({ chat, key: first.tabs[0].key }),
      show('b')
    )

    expect(names(panel)).toEqual(['a.txt', 'start page', 'b.txt'])
  })

  it('at another place drops the later steps and adds one', () => {
    const steps = [show('a', place(1)), show('a', place(2)), show('a', place(3))]
    const panel = after(...steps, stepped({ chat, by: -1 }), stepped({ chat, by: -1 }), show('a', place(4)))

    expect(places(panel)).toEqual([1, 4])
    expect(active(panel)?.step).toBe(1)
  })

  it('at the shown place adds no step, but asks again', () => {
    const once = after(show('a', place(1)))
    const twice = after(show('a', place(1)), show('a', place(1)))

    expect(places(twice)).toEqual([1])
    expect(active(twice)!.asked).toBe(active(once)!.asked + 1)
  })

  it('without a place keeps the step of a tab that is there, and asks again', () => {
    const before = after(show('a', place(1)), show('a', place(2)))
    const panel = after(show('a', place(1)), show('a', place(2)), show('a'))

    expect(places(panel)).toEqual([1, 2])
    expect(active(panel)?.step).toBe(1)
    expect(active(panel)!.asked).toBe(active(before)!.asked + 1)
  })
})

describe('web pages', () => {
  const page = (url: string | null, key?: string): UnknownAction => pageOpened({ chat, url, key })
  const said = (tab: number, change: Partial<PageState> = {}): UnknownAction =>
    pageChanged({
      tab,
      url: 'https://a.test/',
      title: 'A',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      failure: null,
      ...change
    })
  const addresses = (panel: ChatPanel): unknown[] => panel.tabs.map((tab) => tab.page?.opened ?? tab.key)

  it('an address opens in a new tab at the end, shown, in an open panel', () => {
    const panel = after(show('a'), show('b'), show('a'), panelClosed({ chat }), page('https://a.test/'))

    expect(addresses(panel)).toEqual(['a', 'b', 'https://a.test/'])
    expect(panel.open).toBe(true)
    const tab = active(panel)!
    expect(tab.key).toBe(`page-${tab.id}`)
    expect(tab).toMatchObject({ file: null, page: { opened: 'https://a.test/', url: '', failure: null } })
  })

  it('takes the place of an active start page, and only of an active one', () => {
    expect(addresses(after(tabAdded({ chat }), show('a'), tabAdded({ chat }), page(null)))).toEqual(['a', ''])
    expect(addresses(after(show('a'), tabAdded({ chat }), show('a'), page(null)))).toEqual(['a', 'start', ''])
  })

  it('with the key of a page tab opens the address there and forgets the failure', () => {
    const before = [page('https://a.test/'), said(1, { failure: 'unreachable' }), show('b')]
    const panel = after(...before, panelClosed({ chat }), page('https://b.test/', 'page-1'))

    expect(addresses(panel)).toEqual(['https://b.test/', 'b'])
    expect(panel).toMatchObject({ active: 'page-1', open: true })
    expect(active(panel)?.page).toMatchObject({ url: 'https://a.test/', failure: null })
  })

  it.each(['page-9', 'b'])('with the key %s, which no page has, does nothing', (key) => {
    const before = [page('https://a.test/'), show('b'), panelClosed({ chat })]

    expect(after(...before, page('https://b.test/', key))).toEqual(after(...before))
  })

  it('what main says reaches the tab in whichever chat has it', () => {
    const actions = [
      page('https://a.test/'),
      pageOpened({ chat: 'c2', url: 'https://b.test/' }),
      said(2, { url: 'https://b.test/', title: 'B', loading: true, canGoBack: true })
    ]
    const { chats } = actions.reduce(panelSlice.reducer, panelSlice.getInitialState())

    expect(chats[chat].tabs[0].page).toMatchObject({ url: '', title: '' })
    expect(chats.c2.tabs[0].page).toEqual({
      opened: 'https://b.test/',
      url: 'https://b.test/',
      title: 'B',
      loading: true,
      canGoBack: true,
      canGoForward: false,
      failure: null,
      muted: false,
      viewport: 'responsive'
    })
  })

  const muted = (key: string, on: boolean): UnknownAction => pageMuted({ chat, key, muted: on })
  const sized = (key: string): UnknownAction => pageSized({ chat, key, viewport: 'phone' })
  const zoomedTo = (key: string, zoom: number): UnknownAction => zoomed({ chat, key, zoom })

  it('a page is muted and sized, and a key that no page has does nothing', () => {
    const before = [show('a'), page('https://a.test/')]
    const tab = active(after(...before, muted('page-2', true), sized('page-2')))!

    expect(tab.page).toMatchObject({ muted: true, viewport: 'phone' })
    expect(active(after(...before, muted('page-2', true), muted('page-2', false)))?.page?.muted).toBe(false)
    for (const key of ['page-9', 'a']) {
      expect(after(...before, muted(key, true), sized(key))).toEqual(after(...before))
    }
  })

  it('a page zooms between 50% and 200%, a file to 300%', () => {
    const before = [show('a'), page('https://a.test/')]

    expect(after(...before, zoomedTo('page-2', 3)).tabs.map(({ zoom }) => zoom)).toEqual([1, 2])
    expect(after(...before, zoomedTo('page-2', 0.25)).tabs.map(({ zoom }) => zoom)).toEqual([1, 0.5])
    expect(after(...before).tabs.map(zoomStepsOf)).toEqual([
      { min: 0.5, max: 3, by: 0.25 },
      { min: 0.5, max: 2, by: 0.25 }
    ])
  })

  it('sound, zoom and viewport survive a new address and what main says', () => {
    const set = [page('https://a.test/'), muted('page-1', true), sized('page-1'), zoomedTo('page-1', 1.5)]
    const tab = active(after(...set, page('https://b.test/', 'page-1'), said(1, { url: 'https://b.test/' })))!

    expect(tab).toMatchObject({ zoom: 1.5, page: { muted: true, viewport: 'phone' } })
  })

  it('what main says about a tab that is gone, or is no page, changes nothing', () => {
    const state = [show('a'), page(null)].reduce(panelSlice.reducer, panelSlice.getInitialState())

    expect(panelSlice.reducer(state, said(9))).toBe(state)
    expect(panelSlice.reducer(state, said(1))).toBe(state)
  })

  const passage = (text: string, url = 'https://a.test/'): UnknownAction =>
    pageShown({ chat, url: `${url}#:~:text=${text}` })

  it('a second passage of an open page reuses its tab', () => {
    const before = [passage('one'), said(1, { failure: 'unreachable' }), show('b'), panelClosed({ chat })]
    const panel = after(...before, passage('two'))

    expect(addresses(panel)).toEqual(['https://a.test/#:~:text=two', 'b'])
    expect(panel).toMatchObject({ active: 'page-1', open: true })
    expect(active(panel)?.page).toMatchObject({ failure: null })
    expect(active(panel)?.asked).toBeGreaterThan(after(...before).tabs[0].asked)
  })

  it('a page that moved on from there is reused too, by the address it was opened with', () => {
    const moved = said(1, { url: 'https://a.test/elsewhere' })
    const panel = after(passage('one'), moved, passage('two'))

    expect(addresses(panel)).toEqual(['https://a.test/#:~:text=two'])
  })

  it('a tab that is at the address wins over one that was opened with it', () => {
    const before = [passage('one'), said(1, { url: 'https://b.test/' }), page('https://c.test/'), said(2)]
    const panel = after(...before, passage('two'))

    expect(addresses(panel)).toEqual(['https://a.test/#:~:text=one', 'https://a.test/#:~:text=two'])
    expect(panel.active).toBe('page-2')
  })

  it("the same page in another chat doesn't reuse its tab", () => {
    const actions = [pageShown({ chat: 'c2', url: 'https://a.test/' }), passage('one')]
    const { chats } = actions.reduce(panelSlice.reducer, panelSlice.getInitialState())

    expect(chats.c2.tabs[0].page?.opened).toBe('https://a.test/')
    expect(addresses(chats[chat])).toEqual(['https://a.test/#:~:text=one'])
  })

  it('a shown page replaces an active start page, and not an active file', () => {
    expect(addresses(after(tabAdded({ chat }), passage('one')))).toEqual(['https://a.test/#:~:text=one'])
    expect(addresses(after(show('a'), passage('one')))).toEqual(['a', 'https://a.test/#:~:text=one'])
  })

  it('a file never takes the place of a page', () => {
    expect(addresses(after(page(null), show('a')))).toEqual(['', 'a'])
  })

  it("a new chat's pages keep their tabs when it gets its id", () => {
    const opened = pageOpened({ chat: newChatKey, url: 'https://a.test/' })
    const before = panelSlice.reducer(undefined, opened)

    expect(panelSlice.reducer(before, panelMoved({ to: chat })).chats[chat]).toEqual(before.chats[newChatKey])
  })
})

describe('tabs', () => {
  it('adds a start page at the end, selects it and opens the panel', () => {
    const panel = after(show('a'), panelClosed({ chat }), tabAdded({ chat }))

    expect(names(panel)).toEqual(['a.txt', 'start page'])
    expect(active(panel)?.file).toBeNull()
    expect(panel.open).toBe(true)
  })

  it('selects a start page that exists instead of adding another', () => {
    const panel = after(tabAdded({ chat }), show('a'), tabAdded({ chat }), show('b'), tabAdded({ chat }))
    const again = after(tabAdded({ chat }), tabAdded({ chat }))

    expect(names(panel)).toEqual(['a.txt', 'b.txt', 'start page'])
    expect(names(again)).toEqual(['start page'])
    expect(active(again)?.file).toBeNull()
  })

  it.each([
    ['the one that takes its position', 'b', 'c.txt'],
    ['the last one when it was the last', 'c', 'b.txt']
  ])('closing the active tab selects %s', (_name, closed, next) => {
    const panel = after(show('a'), show('b'), show('c'), show(closed), tabClosed({ chat, key: closed }))

    expect(panel.tabs).toHaveLength(2)
    expect(activeName(panel)).toBe(next)
    expect(panel.open).toBe(true)
  })

  it('closing another tab keeps the active one', () => {
    const panel = after(show('a'), show('b'), tabClosed({ chat, key: 'a' }))

    expect(names(panel)).toEqual(['b.txt'])
    expect(activeName(panel)).toBe('b.txt')
  })

  it('closing the last tab closes the panel and ends expanded', () => {
    const panel = after(show('a'), panelExpanded({ chat, expanded: true }), tabClosed({ chat, key: 'a' }))

    expect(panel).toEqual({ tabs: [], active: null, open: false, expanded: false })
  })
})

describe('the panel', () => {
  it('opens with a start page in a chat without tabs', () => {
    const panel = after(panelToggled({ chat }))

    expect(panel.open).toBe(true)
    expect(names(panel)).toEqual(['start page'])
  })

  it.each([
    ['closing', panelClosed({ chat })],
    ['toggling', panelToggled({ chat })]
  ])('%s keeps the tabs and ends expanded', (_name, action) => {
    const actions = [show('a'), show('b'), panelExpanded({ chat, expanded: true }), action]

    expect(after(...actions)).toMatchObject({ open: false, expanded: false, active: 'b' })
    const again = after(...actions, panelToggled({ chat }))
    expect(names(again)).toEqual(['a.txt', 'b.txt'])
    expect(again).toMatchObject({ open: true, expanded: false })
  })

  it('steps through the places, stays inside them, and asks each time', () => {
    const start = [show('a', place(1)), show('a', place(2))]
    const back = after(...start, stepped({ chat, by: -1 }))
    expect(active(back)).toMatchObject({ step: 0, asked: active(after(...start))!.asked + 1 })

    expect(after(...start, stepped({ chat, by: -1 }), stepped({ chat, by: -1 }))).toEqual(back)
    expect(after(...start, stepped({ chat, by: 1 }))).toEqual(after(...start))
    expect(active(after(...start, stepped({ chat, by: -1 }), stepped({ chat, by: 1 })))?.step).toBe(1)
  })

  it("zooms one tab, between 50% and 300%, and keeps it when the tab's file is shown again", () => {
    const zoom = (key: string, to: number): UnknownAction => zoomed({ chat, key, zoom: to })
    const zooms = (...actions: UnknownAction[]): number[] =>
      after(show('a'), show('b'), ...actions).tabs.map((tab) => tab.zoom)

    expect(zooms()).toEqual([1, 1])
    expect(zooms(zoom('a', 1.25), show('a', place(3)))).toEqual([1.25, 1])
    expect(zooms(zoom('a', 0.25), zoom('b', 3.25))).toEqual([0.5, 3])
    expect(zooms(zoom('gone', 2))).toEqual([1, 1])
  })

  it('keeps one width for all chats', () => {
    expect(panelSlice.getInitialState().width).toBeNull()
    expect(panelSlice.reducer(undefined, panelResized(500)).width).toBe(500)
  })

  it("hands a new chat's panel to the chat it became", () => {
    const before = [fileShown({ chat: newChatKey, file: file('a'), place: null })]
    const state = [...before, panelMoved({ to: chat })].reduce(
      panelSlice.reducer,
      panelSlice.getInitialState()
    )

    expect(Object.keys(state.chats)).toEqual([chat])
    expect(names(state.chats[chat])).toEqual(['a.txt'])
    expect(state.chats[chat].open).toBe(true)
  })

  it('moving nothing changes nothing', () => {
    const state = panelSlice.reducer(undefined, show('a'))

    expect(panelSlice.reducer(state, panelMoved({ to: 'c2' }))).toBe(state)
  })
})

describe('in the app', () => {
  const app = (): { store: AppStore; fake: FakePlatform } => {
    const fake = fakePlatform()
    const store = createApp({ platform: fake.platform })
    store.dispatch(navigated({ tab: 'chat', chatId: chat }))
    store.dispatch(show('a'))
    return { store, fake }
  }
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  it('a chat without a panel always reads the same empty one', () => {
    const { store } = app()

    expect(selectChatPanel(store.getState(), 'c2')).toEqual({
      tabs: [],
      active: null,
      open: false,
      expanded: false
    })
    expect(selectChatPanel(store.getState(), 'c2')).toBe(selectChatPanel(store.getState(), 'c3'))
  })

  it("drops a deleted chat's panel, and only that one", () => {
    const { store } = app()
    store.dispatch(fileShown({ chat: 'c2', file: file('b'), place: null }))

    store.dispatch(
      coreEvent({ type: 'chat.deleted', stream: 'chat:c1', v: 1, time: 0, data: { chatId: chat } } as Event)
    )

    expect(selectChatPanel(store.getState(), chat).tabs).toEqual([])
    expect(selectChatPanel(store.getState(), 'c2').tabs).toHaveLength(1)
  })

  it.each<[string, Route, string]>([
    ['a chat', { tab: 'chat', chatId: 'c1' }, 'c1'],
    ['a new chat', { tab: 'chat' }, newChatKey],
    ["a project's page", { tab: 'chat', projectId: 'p1' }, 'project:p1'],
    ['a new chat in a project', { tab: 'chat', projectId: 'p1', newChat: true }, newChatKey]
  ])('knows the panel of %s', (_name, route, key) => {
    const { store } = app()
    store.dispatch(navigated({ tab: 'chat', chatId: 'c0' }))

    store.dispatch(navigated(route))

    expect(selectShownChat(store.getState())).toBe(key)
  })

  it("drops a deleted project's panel, and only that one", () => {
    const { store } = app()
    const [gone, other] = [projectPanelKey('p1'), projectPanelKey('p2')]
    store.dispatch(fileShown({ chat: gone, file: file('b'), place: null }))
    store.dispatch(fileShown({ chat: other, file: file('b'), place: null }))

    store.dispatch(
      coreEvent({
        type: 'project.deleted',
        stream: 'system',
        v: 1,
        time: 0,
        data: { projectId: 'p1' }
      } as Event)
    )

    expect(selectChatPanel(store.getState(), gone).tabs).toEqual([])
    expect(selectChatPanel(store.getState(), other).tabs).toHaveLength(1)
    expect(selectChatPanel(store.getState(), chat).tabs).toHaveLength(1)
  })

  it('bringing back a sidebar that yields closes the panel on screen at once', () => {
    const { store } = app()
    store.dispatch(fileShown({ chat: 'c2', file: file('b'), place: null }))
    store.dispatch(sidebarYieldsSet(true))

    store.dispatch(sidebarToggled())

    expect(selectSidebarOpen(store.getState())).toBe(true)
    expect(selectChatPanel(store.getState(), chat)).toMatchObject({ open: false, active: 'a' })
    expect(selectChatPanel(store.getState(), 'c2').open).toBe(true)
  })

  it('a normal toggle of the sidebar leaves the panel open', () => {
    const { store } = app()

    store.dispatch(sidebarToggled())

    expect(selectChatPanel(store.getState(), chat).open).toBe(true)
  })

  it('hiding the sidebar for the panel saves nothing; toggling saves what the user chose', async () => {
    const { store, fake } = app()
    await settle()
    fake.prefs.update.mockClear()

    store.dispatch(sidebarYieldsSet(true))
    await settle()
    expect(selectSidebarOpen(store.getState())).toBe(false)
    expect(fake.prefs.update).not.toHaveBeenCalled()

    store.dispatch(sidebarToggled())
    await settle()
    expect(fake.prefs.update.mock.calls).toEqual([[{ sidebarOpen: true }]])
  })

  describe('a call to main that fails', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => {
      vi.restoreAllMocks()
    })
    const shownMessages = (): string[] =>
      renderHook(() => useMessages()).result.current.map(({ text }) => text)

    it('says that the page could not be opened', async () => {
      const { store, fake } = app()
      fake.browser.open.mockRejectedValueOnce(new Error('Unknown page'))

      store.dispatch(pageOpened({ chat, url: 'https://a.test/' }))
      await settle()

      expect(shownMessages()).toEqual(["Couldn't open the page"])
    })

    it('says that the page could not be changed', async () => {
      const { store, fake } = app()
      store.dispatch(pageOpened({ chat, url: 'https://a.test/' }))
      const key = selectChatPanel(store.getState(), chat).active!
      fake.browser.setZoom.mockRejectedValueOnce(new Error('Unknown page'))

      store.dispatch(zoomed({ chat, key, zoom: 1.5 }))
      await settle()

      expect(shownMessages()).toEqual(["Couldn't change the page"])
    })

    it('only logs that the page of a closed tab could not be closed', async () => {
      const { store, fake } = app()
      store.dispatch(pageOpened({ chat, url: 'https://a.test/' }))
      const key = selectChatPanel(store.getState(), chat).active!
      fake.browser.close.mockRejectedValueOnce(new Error('Unknown page'))

      store.dispatch(tabClosed({ chat, key }))
      await settle()

      expect(console.error).toHaveBeenCalledWith('Could not close a page', expect.any(Error))
      expect(shownMessages()).toEqual([])
    })
  })
})
