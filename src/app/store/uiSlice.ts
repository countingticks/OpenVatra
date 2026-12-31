// UI state that several parts of the window share: where the window is (a route), whether the sidebar is shown, and where
// you've been (for Back / Forward).
// A slice is one feature's state plus the reducers that change it; Redux Toolkit writes the action types and
// action creators from the reducer names.
import { createSlice, type PayloadAction } from '@reduxjs/toolkit'
import { sameRoute, type Route } from './route'

/** The Settings dialog's sections, in nav order. */
export const settingsSections = ['general', 'models', 'chat', 'prompts'] as const
export type SettingsSection = (typeof settingsSections)[number]

/** What Settings › Models shows: its list, or the page opened from it: a model's, or Get more models. */
export type ModelsPage = { page: 'list' } | { page: 'model'; id: string } | { page: 'more' }

/** What Settings › Prompts shows: its lists, or the editor of a file or of a new one. */
export type PromptsPage =
  { page: 'list' } | { page: 'edit'; name: string } | { page: 'new'; persona: boolean }

/** Where Settings opens: a section, and for Models and Prompts the page in it. */
export type SettingsTarget =
  | { section?: SettingsSection; page?: undefined }
  | { section: 'models'; page: 'more' }
  | { section: 'prompts'; page: PromptsPage }

export interface UiState {
  /** Where the window is: what is open in it. */
  route: Route
  /** Whether the user wants the sidebar; saved. */
  sidebarOpen: boolean
  /** The side panel needs the sidebar's room: it is hidden, and `sidebarOpen` keeps what the user chose. */
  sidebarYields: boolean
  /** The width the user wants the sidebar to have; null: the usual one. Kept in the host's storage. */
  sidebarWidth: number | null
  /** Where Back goes, most recent last (a stack). Lives here, not in its own slice, because every move changes
   * the history and the route together. Not saved across restarts. */
  back: Route[]
  /** Where Forward goes after going back, most recent last; emptied by navigating somewhere new. */
  forward: Route[]
  /** The Settings dialog is open. Not saved: the app never reopens with a dialog in the way. */
  settingsOpen: boolean
  /** Which section the dialog shows. */
  settingsSection: SettingsSection
  /** Which page Settings › Models shows. */
  modelsPage: ModelsPage
  /** Which page Settings › Prompts shows. */
  promptsPage: PromptsPage
  /** The command palette (Ctrl+K) is open. Not saved. */
  paletteOpen: boolean
  /** A chat picked for its text, and that text, until the chat has opened Find on it. Not saved. */
  foundText: { chatId: string; text: string } | null
}

/** Enough to go back a long way, small enough that the history never grows without bound. */
export const historyLimit = 50

export const initialUiState: UiState = {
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
}

/** Moves to a route: the old one goes on the Back stack. */
function navigate(state: UiState, route: Route): void {
  // A chat left before it had loaded doesn't open with Find later.
  state.foundText = null
  if (sameRoute(route, state.route)) return
  state.back.push(state.route)
  if (state.back.length > historyLimit) state.back.shift()
  // A new move makes the old "forward" path meaningless, as in a browser.
  state.forward = []
  state.route = route
}

const isChat = (route: Route, chatId: string): boolean => route.chatId === chatId

/** The routes without `chatId`'s and without one that would then stand beside its equal. */
function withoutChat(routes: Route[], chatId: string): Route[] {
  const kept: Route[] = []
  let removed = false
  for (const route of routes) {
    if (isChat(route, chatId)) {
      removed = true
      continue
    }
    const last = kept.at(-1)
    if (!removed || last === undefined || !sameRoute(last, route)) kept.push(route)
    removed = false
  }
  return kept
}

/** Puts `next` in the place of every route that matches, without a move. */
function replaceRoutes(state: UiState, matches: (route: Route) => boolean, next: Route): void {
  const replace = (route: Route): Route => (matches(route) ? next : route)
  state.route = replace(state.route)
  state.back = state.back.map(replace)
  state.forward = state.forward.map(replace)
}

export const uiSlice = createSlice({
  name: 'ui',
  initialState: initialUiState,
  // Reducers look like they mutate `state`, but Redux Toolkit (via Immer) turns that into a new, immutable state.
  reducers: {
    navigated(state, action: PayloadAction<Route>) {
      navigate(state, action.payload)
    },
    /** Changes what is open without a history entry: a new chat that got its id is still the same place. */
    routeReplaced(state, action: PayloadAction<Route>) {
      state.foundText = null
      if (sameRoute(action.payload, state.route)) return
      state.route = action.payload
    },
    wentBack(state) {
      state.foundText = null
      const previous = state.back.pop()
      if (previous === undefined) return
      state.forward.push(state.route)
      state.route = previous
    },
    wentForward(state) {
      state.foundText = null
      const next = state.forward.pop()
      if (next === undefined) return
      state.back.push(state.route)
      state.route = next
    },
    /** A chat picked for what it says: it is opened, and told what to find, also when it is open already. */
    chatFound(state, action: PayloadAction<{ chatId: string; text: string }>) {
      navigate(state, { tab: 'chat', chatId: action.payload.chatId })
      state.foundText = action.payload
    },
    foundTextTaken(state) {
      state.foundText = null
    },
    /** Takes a deleted chat out of the history: Back and Forward never lead to it. */
    chatForgotten(state, action: PayloadAction<string>) {
      const chatId = action.payload
      for (const stack of ['back', 'forward'] as const) {
        const next = withoutChat(state[stack], chatId)
        if (next.length === state[stack].length) continue
        // The end of each stack stands beside the current route.
        while (next.length > 0 && sameRoute(next[next.length - 1], state.route)) next.pop()
        state[stack] = next
      }
    },
    /** Back and Forward lead nowhere any more. */
    historyCleared(state) {
      state.back = []
      state.forward = []
    },
    /** A new temporary chat got its id: wherever the window would lead to the new one, it leads to the chat. */
    temporaryChatStarted(state, action: PayloadAction<string>) {
      const isNew = (route: Route): boolean => route.temporary === true && !route.chatId
      replaceRoutes(state, isNew, { tab: 'chat', chatId: action.payload, temporary: true })
    },
    /** A temporary chat is kept: an ordinary one now in the history too, where leaving it would still delete it. */
    chatKept(state, action: PayloadAction<string>) {
      const chatId = action.payload
      const temporary: Route = { tab: 'chat', chatId, temporary: true }
      replaceRoutes(state, (route) => sameRoute(route, temporary), { tab: 'chat', chatId })
    },
    /** Shows or hides it. Hidden for the side panel it comes back, and the panel closes (registerPanel). */
    sidebarToggled(state) {
      state.sidebarOpen = state.sidebarYields || !state.sidebarOpen
      state.sidebarYields = false
    },
    sidebarYieldsSet(state, action: PayloadAction<boolean>) {
      state.sidebarYields = action.payload
    },
    sidebarResized(state, action: PayloadAction<number | null>) {
      state.sidebarWidth = action.payload
    },
    /** Opens on General, with Models and Prompts on their lists, unless a target says otherwise. */
    settingsOpened(state, action: PayloadAction<SettingsTarget | undefined>) {
      state.settingsOpen = true
      const target = action.payload
      state.settingsSection = target?.section ?? 'general'
      state.modelsPage = target?.section === 'models' && target.page ? { page: 'more' } : { page: 'list' }
      state.promptsPage = target?.section === 'prompts' && target.page ? target.page : { page: 'list' }
    },
    modelsPageOpened(state, action: PayloadAction<ModelsPage>) {
      state.modelsPage = action.payload
    },
    promptsPageOpened(state, action: PayloadAction<PromptsPage>) {
      state.promptsPage = action.payload
    },
    settingsSectionSelected(state, action: PayloadAction<SettingsSection>) {
      state.settingsSection = action.payload
      state.modelsPage = { page: 'list' }
      state.promptsPage = { page: 'list' }
    },
    paletteToggled(state) {
      state.paletteOpen = !state.paletteOpen
    },
    paletteClosed(state) {
      state.paletteOpen = false
    },
    settingsClosed(state) {
      state.settingsOpen = false
    }
  },
  selectors: {
    selectRoute: (state) => state.route,
    /** Whether it is shown. */
    selectSidebarOpen: (state) => state.sidebarOpen && !state.sidebarYields,
    selectSidebarWidth: (state) => state.sidebarWidth,
    selectCanGoBack: (state) => state.back.length > 0,
    selectCanGoForward: (state) => state.forward.length > 0,
    selectSettingsOpen: (state) => state.settingsOpen,
    selectSettingsSection: (state) => state.settingsSection,
    selectModelsPage: (state) => state.modelsPage,
    selectPromptsPage: (state) => state.promptsPage,
    selectPaletteOpen: (state) => state.paletteOpen,
    selectFoundText: (state) => state.foundText
  }
})

export const {
  navigated,
  routeReplaced,
  wentBack,
  wentForward,
  chatFound,
  foundTextTaken,
  chatForgotten,
  historyCleared,
  temporaryChatStarted,
  chatKept,
  sidebarToggled,
  sidebarYieldsSet,
  sidebarResized,
  settingsOpened,
  settingsSectionSelected,
  settingsClosed,
  modelsPageOpened,
  promptsPageOpened,
  paletteToggled,
  paletteClosed
} = uiSlice.actions
export const {
  selectRoute,
  selectSidebarOpen,
  selectSidebarWidth,
  selectCanGoBack,
  selectCanGoForward,
  selectSettingsOpen,
  selectSettingsSection,
  selectModelsPage,
  selectPromptsPage,
  selectPaletteOpen,
  selectFoundText
} = uiSlice.selectors
