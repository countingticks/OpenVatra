import { describe, expect, it } from 'vitest'
import {
  chatForgotten,
  chatFound,
  chatKept,
  foundTextTaken,
  historyLimit,
  initialUiState,
  navigated,
  routeReplaced,
  selectCanGoBack,
  selectCanGoForward,
  selectFoundText,
  selectRoute,
  selectSidebarOpen,
  settingsClosed,
  settingsOpened,
  settingsSectionSelected,
  modelsPageOpened,
  promptsPageOpened,
  paletteClosed,
  paletteToggled,
  sidebarToggled,
  sidebarYieldsSet,
  temporaryChatStarted,
  uiSlice,
  wentBack,
  wentForward,
  type UiState
} from '@app/store/uiSlice'
import type { Route } from '@app/store/route'

// A reducer is a pure function (state, action) → next state, so it's tested by calling it directly.
const reduce = uiSlice.reducer

/** The state after navigating to these routes in order, starting from Chat. */
const go = (...routes: Route[]): UiState =>
  routes.reduce((state, route) => reduce(state, navigated(route)), initialUiState)

const chat = (chatId: string): Route => ({ tab: 'chat', chatId })

describe('ui slice', () => {
  it('starts on Chat with the sidebar open and no history', () => {
    expect(reduce(undefined, { type: 'unknown' })).toEqual({
      route: { tab: 'chat' },
      sidebarOpen: true,
      sidebarYields: false,
      sidebarWidth: null,
      back: [],
      forward: [],
      settingsOpen: false,
      settingsSection: 'general',
      modelsPage: { page: 'list' },
      promptsPage: { page: 'list' },
      paletteOpen: false,
      foundText: null
    })
  })

  it('opens and closes the Settings dialog without changing what is open', () => {
    const open = reduce(go(chat('a')), settingsOpened())
    expect(open).toMatchObject({ settingsOpen: true, route: chat('a') })
    expect(reduce(open, settingsClosed()).settingsOpen).toBe(false)
  })

  it('toggles and closes the command palette without touching the route or history', () => {
    const start = go(chat('a'))
    const open = reduce(start, paletteToggled())
    expect(open.paletteOpen).toBe(true)
    expect(reduce(open, paletteToggled()).paletteOpen).toBe(false)
    expect(reduce(open, paletteClosed()).paletteOpen).toBe(false)
    expect(open).toMatchObject({ route: start.route, back: start.back, forward: start.forward })
  })

  it('opens Settings on General unless a section is named, and switches sections', () => {
    const onModels = reduce(initialUiState, settingsOpened({ section: 'models' }))
    expect(onModels.settingsSection).toBe('models')
    expect(reduce(onModels, settingsSectionSelected('general')).settingsSection).toBe('general')
    expect(reduce(onModels, settingsOpened()).settingsSection).toBe('general')
  })

  it('settingsOpened() resets the page; a target sets section and page', () => {
    const target = reduce(initialUiState, settingsOpened({ section: 'models', page: 'more' }))
    expect(target).toMatchObject({ settingsSection: 'models', modelsPage: { page: 'more' } })

    expect(reduce(target, settingsOpened())).toMatchObject({
      settingsSection: 'general',
      modelsPage: { page: 'list' },
      paletteOpen: false
    })
    expect(reduce(target, modelsPageOpened({ page: 'list' })).modelsPage).toEqual({ page: 'list' })
  })

  it('goes to the Models list when a section is selected, Models included', () => {
    const more = reduce(initialUiState, settingsOpened({ section: 'models', page: 'more' }))
    expect(reduce(more, settingsSectionSelected('models')).modelsPage).toEqual({ page: 'list' })
    expect(reduce(more, settingsSectionSelected('chat')).modelsPage).toEqual({ page: 'list' })
  })

  it("goes to the Models list from a model's page when Models is selected", () => {
    const onModel = reduce(
      reduce(initialUiState, settingsOpened({ section: 'models' })),
      modelsPageOpened({ page: 'model', id: 'm' })
    )
    expect(onModel.modelsPage).toEqual({ page: 'model', id: 'm' })

    expect(reduce(onModel, settingsSectionSelected('models')).modelsPage).toEqual({ page: 'list' })
  })

  it.each([
    ['the Prompts section', { section: 'prompts' } as const, { page: 'list' }],
    [
      'a prompt',
      { section: 'prompts', page: { page: 'edit', name: 'tutor' } } as const,
      { page: 'edit', name: 'tutor' }
    ],
    [
      'a new persona',
      { section: 'prompts', page: { page: 'new', persona: true } } as const,
      { page: 'new', persona: true }
    ]
  ])('opens Settings on %s', (_name, target, page) => {
    const open = reduce(initialUiState, settingsOpened(target))

    expect(open).toMatchObject({
      settingsSection: 'prompts',
      promptsPage: page,
      modelsPage: { page: 'list' }
    })
    expect(reduce(open, settingsOpened()).promptsPage).toEqual({ page: 'list' })
  })

  it("keeps Models' page apart from Prompts'", () => {
    const models = reduce(initialUiState, settingsOpened({ section: 'models', page: 'more' }))
    expect(models.promptsPage).toEqual({ page: 'list' })

    const editing = reduce(models, promptsPageOpened({ page: 'edit', name: 'tutor' }))
    expect(editing.modelsPage).toEqual({ page: 'more' })
    expect(reduce(editing, modelsPageOpened({ page: 'list' })).promptsPage).toEqual({
      page: 'edit',
      name: 'tutor'
    })

    expect(reduce(editing, settingsSectionSelected('prompts'))).toMatchObject({
      promptsPage: { page: 'list' },
      modelsPage: { page: 'list' }
    })
  })

  it('closes the sidebar, then opens it again', () => {
    const closed = reduce(initialUiState, sidebarToggled())
    expect(closed.sidebarOpen).toBe(false)
    expect(reduce(closed, sidebarToggled()).sidebarOpen).toBe(true)
  })

  it.each([true, false])('hides a yielding sidebar, and a toggle brings it back (it was open: %s)', (was) => {
    const yielding = reduce({ ...initialUiState, sidebarOpen: was }, sidebarYieldsSet(true))
    expect(yielding.sidebarOpen).toBe(was)
    expect(selectSidebarOpen({ ui: yielding })).toBe(false)

    const back = reduce(yielding, sidebarToggled())
    expect(back).toMatchObject({ sidebarOpen: true, sidebarYields: false })
    expect(selectSidebarOpen({ ui: back })).toBe(true)
  })

  it('never changes the state it was given', () => {
    const before = structuredClone(initialUiState)
    reduce(initialUiState, navigated(chat('a')))
    expect(initialUiState).toEqual(before)
  })

  it('reads its values from the whole app state', () => {
    const route = chat('a')
    const state = { ui: { ...initialUiState, route, sidebarOpen: false } }
    expect(selectRoute(state)).toBe(route)
    expect(selectSidebarOpen(state)).toBe(false)
  })
})

describe('back and forward', () => {
  it('remembers where you came from', () => {
    const state = go(chat('a'), chat('b'))

    expect(state.back).toEqual([{ tab: 'chat' }, chat('a')])
    expect(selectCanGoBack({ ui: state })).toBe(true)
    expect(selectCanGoForward({ ui: state })).toBe(false)
  })

  it('goes back one step at a time, and forward again', () => {
    let state = go(chat('a'), chat('b'))

    state = reduce(state, wentBack())
    expect(state.route).toEqual(chat('a'))
    state = reduce(state, wentBack())
    expect(state.route).toEqual({ tab: 'chat' })

    state = reduce(state, wentForward())
    expect(state.route).toEqual(chat('a'))
    state = reduce(state, wentForward())
    expect(state.route).toEqual(chat('b'))
  })

  it('forgets the forward path when you move on after going back, as a browser does', () => {
    let state = go(chat('a'), chat('b'))
    state = reduce(state, wentBack())

    state = reduce(state, navigated(chat('b')))

    expect(state.forward).toEqual([])
    expect(state.back).toEqual([{ tab: 'chat' }, chat('a')])
  })

  it('does nothing when there is nowhere to go', () => {
    expect(reduce(initialUiState, wentBack())).toEqual(initialUiState)
    expect(reduce(initialUiState, wentForward())).toEqual(initialUiState)
  })

  it('records a move to a chat id, and clears forward', () => {
    let state = go(chat('a'), chat('b'))
    state = reduce(state, wentBack())
    expect(state.forward).toEqual([chat('b')])

    state = reduce(state, navigated(chat('c')))

    expect(state.route).toEqual(chat('c'))
    expect(state.back).toEqual([{ tab: 'chat' }, chat('a')])
    expect(state.forward).toEqual([])
  })

  it('changes nothing when navigating to the current route', () => {
    const state = go(chat('a'))

    expect(reduce(state, navigated(chat('a')))).toBe(state)
  })

  it(`keeps at most ${historyLimit} steps`, () => {
    const many = Array.from({ length: historyLimit + 10 }, (_, i) => chat(String(i)))

    expect(go(...many).back).toHaveLength(historyLimit)
  })

  it('goes to the chat found by its text and keeps the text until it is taken', () => {
    const found = { chatId: 'b', text: 'zebra' }
    const state = reduce(go(chat('a')), chatFound(found))

    expect(state).toMatchObject({ route: chat('b'), back: [{ tab: 'chat' }, chat('a')] })
    expect(selectFoundText({ ui: state })).toEqual(found)
    expect(reduce(state, foundTextTaken()).foundText).toBeNull()
  })

  it('gives the open chat its text without a history entry', () => {
    const before = go(chat('a'))
    const state = reduce(before, chatFound({ chatId: 'a', text: 'zebra' }))

    expect(state.back).toEqual(before.back)
    expect(state.foundText).toEqual({ chatId: 'a', text: 'zebra' })
  })

  it.each([
    ['navigating', navigated(chat('c'))],
    ['navigating to the same place', navigated(chat('b'))],
    ['replacing the route', routeReplaced(chat('c'))],
    ['going back', wentBack()],
    ['going forward', wentForward()]
  ])('drops the text on %s', (_name, action) => {
    const ahead = reduce(go(chat('a'), chat('b'), chat('c')), wentBack())
    const state = reduce(ahead, chatFound({ chatId: 'b', text: 'zebra' }))

    expect(reduce(state, action).foundText).toBeNull()
  })

  describe('forgetting a chat', () => {
    const temporary: Route = { tab: 'chat', chatId: 't', temporary: true }

    it('goes Back to the place before a temporary chat that was left', () => {
      const state = reduce(go(chat('a'), temporary, chat('b')), chatForgotten('t'))

      expect(state.route).toEqual(chat('b'))
      expect(reduce(state, wentBack()).route).toEqual(chat('a'))
    })

    it('takes it out of Forward', () => {
      const state = reduce(reduce(go(chat('a'), temporary), wentBack()), chatForgotten('t'))

      expect(state).toMatchObject({ route: chat('a'), back: [{ tab: 'chat' }], forward: [] })
    })

    it('leaves one of two equal neighbours, the current route included', () => {
      const inStack = reduce(go(chat('a'), temporary, chat('a'), chat('b')), chatForgotten('t'))
      expect(inStack.back).toEqual([{ tab: 'chat' }, chat('a')])

      const atRoute = reduce(go(chat('a'), temporary, chat('a')), chatForgotten('t'))
      expect(atRoute.back).toEqual([{ tab: 'chat' }])

      const ahead = go(chat('a'), temporary, chat('a'), chat('b'))
      const back = reduce(reduce(reduce(ahead, wentBack()), wentBack()), wentBack())
      expect(reduce(back, chatForgotten('t')).forward).toEqual([chat('b')])
    })

    it('takes a chat that was left out of Back', () => {
      const state = reduce(go(temporary, chat('a')), chatForgotten('t'))

      expect(state).toMatchObject({ route: chat('a'), back: [{ tab: 'chat' }], forward: [] })
    })

    it('changes nothing for a chat that was never open', () => {
      const state = go(chat('a'), chat('b'))

      expect(reduce(state, chatForgotten('t'))).toBe(state)
    })
  })

  it('gives a new temporary chat its id, and makes it ordinary, wherever it stands', () => {
    const empty: Route = { tab: 'chat', temporary: true }
    const started = reduce(go(empty, chat('a')), temporaryChatStarted('t'))
    const temporary: Route = { ...empty, chatId: 't' }
    const inProject: Route = { ...empty, projectId: 'p', newChat: true }
    expect(reduce(go(inProject), temporaryChatStarted('t')).route).toEqual(temporary)
    expect(started).toMatchObject({ route: chat('a'), back: [{ tab: 'chat' }, temporary], forward: [] })

    const kept = reduce(started, chatKept('t'))
    expect(kept).toMatchObject({ route: chat('a'), back: [{ tab: 'chat' }, chat('t')], forward: [] })
  })

  it('replaces a new chat with its id without a Back entry', () => {
    const state = reduce(initialUiState, routeReplaced(chat('c1')))

    expect(selectRoute({ ui: state })).toEqual(chat('c1'))
    expect(selectCanGoBack({ ui: state })).toBe(false)
  })
})
