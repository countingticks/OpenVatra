// The side panel of each chat: its tabs, the one shown, and whether it is open. Not kept over a restart (decision 175).
import { createSlice, type PayloadAction, type WithSlice } from '@reduxjs/toolkit'
import { coreEvent } from '@app/core/events'
import type { Attachment } from '@app/core/generated'
import { rootReducer, type AppStartListening, type RootState } from '@app/store/store'
import { sidebarToggled, type UiState } from '@app/store/uiSlice'
import { showMessage } from '@app/ui/messages'
import { pageZoom, type PageFailure, type PageState, type Viewport } from '@shared/browser'

export interface PanelFile {
  id: string
  name: string
  pdf: boolean
  /** Opened from the disk, not attached to the chat. */
  opened: boolean
}

/** A passage of a file's text, in UTF-16 units. */
export interface PanelPlace {
  at: number
  len: number
  /** In a PDF: the page (from 1) to open at. The passage can start on an earlier one. */
  page?: number
}

export interface PanelStep {
  place: PanelPlace | null
}

/** A web page's tab. All but `opened`, `muted` and `viewport` is what main last said; main doesn't tell those. */
export interface PanelPage {
  /** The address last asked for here; '' in a new tab. */
  opened: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  failure: PageFailure | null
  muted: boolean
  viewport: Viewport
}

export interface PanelTab {
  /** Its own in every chat, and never used again: the same file opened anew has another. */
  id: number
  /** Which tab of its chat. */
  key: string
  /** Null for a web page and for the start page. */
  file: PanelFile | null
  /** Null for a file and for the start page. */
  page: PanelPage | null
  /** The places it was opened at, for Back and Forward; none on the start page. */
  steps: PanelStep[]
  /** The step shown. */
  step: number
  /** Grows each time a place is asked for, so the view scrolls to it again. */
  asked: number
  /** How large its content is drawn. */
  zoom: number
  /** Grows each time its file is to be read again. */
  reloads: number
}

export interface ChatPanel {
  tabs: PanelTab[]
  /** The shown tab's key; null without tabs. */
  active: string | null
  open: boolean
  /** It covers the chat. */
  expanded: boolean
}

interface PanelState {
  /** By chat id, newChatKey or projectPanelKey. */
  chats: Record<string, ChatPanel>
  /** The width the user gave it, in px; null: half of the room. */
  width: number | null
  /** The next tab's id. */
  nextId: number
}

export const zoomSteps = { min: 0.5, max: 3, by: 0.25 }

/** How far and in which steps this tab zooms: a web page to 200%, a file to 300%. */
export function zoomStepsOf(tab: PanelTab): { min: number; max: number; by: number } {
  return tab.page ? pageZoom : zoomSteps
}

/** Stands for the chat that has no id yet. */
export const newChatKey = 'new'
const projectKeyPrefix = 'project:'
/** Stands for a project's page. */
export const projectPanelKey = (projectId: string): string => `${projectKeyPrefix}${projectId}`
/** The project whose page the key stands for, or null. */
export const projectOfKey = (key: string): string | null =>
  key.startsWith(projectKeyPrefix) ? key.slice(projectKeyPrefix.length) : null
/** Whether the key is a saved chat's id. */
export const isChatId = (key: string): boolean => key !== newChatKey && projectOfKey(key) === null
/** The start page's key; a file's tab has the file's id. */
const startKey = 'start'

const initialState: PanelState = { chats: {}, width: null, nextId: 1 }
const noChats: PanelState['chats'] = {}
const noPanel: ChatPanel = { tabs: [], active: null, open: false, expanded: false }

/** An attached file as the panel keeps it. */
export const panelFile = ({ id, name, mime }: Attachment): PanelFile => ({
  id,
  name,
  pdf: mime === 'application/pdf',
  opened: false
})

const samePlace = (a: PanelPlace | null, b: PanelPlace | null): boolean =>
  a === b || (a !== null && b !== null && a.at === b.at && a.len === b.len && a.page === b.page)

function panelOf(state: PanelState, chat: string): ChatPanel {
  state.chats[chat] ??= { tabs: [], active: null, open: false, expanded: false }
  return state.chats[chat]
}

function activeTab(panel: ChatPanel | undefined): PanelTab | undefined {
  return panel?.tabs.find((tab) => tab.key === panel.active)
}

function newTab(id: number, key: string): PanelTab {
  return { id, key, file: null, page: null, steps: [], step: 0, asked: 0, zoom: 1, reloads: 0 }
}

/** Adds the tab in the place of an active start page, else at the end. */
function addTab(panel: ChatPanel, tab: PanelTab): void {
  const at = panel.tabs.findIndex((candidate) => candidate.key === panel.active)
  if (panel.tabs[at]?.key === startKey) panel.tabs[at] = tab
  else panel.tabs.push(tab)
}

/** A new web page's tab, shown in an open panel. */
function addPage(state: PanelState, panel: ChatPanel, opened: string): void {
  const id = state.nextId++
  const page: PanelPage = {
    opened,
    url: '',
    title: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    failure: null,
    muted: false,
    viewport: 'responsive'
  }
  const added = { ...newTab(id, `page-${id}`), page }
  addTab(panel, added)
  panel.active = added.key
  panel.open = true
}

/** Shows the address in this page tab. */
function goTo(panel: ChatPanel, tab: PanelTab, page: PanelPage, opened: string): void {
  page.opened = opened
  page.failure = null
  // A file that is shown already goes to the page the address names, also when main answers with the same `url`.
  tab.asked += 1
  panel.active = tab.key
  panel.open = true
}

const withoutFragment = (url: string): string => url.split('#', 1)[0]

function showStart(state: PanelState, panel: ChatPanel): void {
  if (!panel.tabs.some((tab) => tab.key === startKey)) panel.tabs.push(newTab(state.nextId++, startKey))
  panel.active = startKey
  panel.open = true
}

function close(panel: ChatPanel | undefined): void {
  if (panel === undefined) return
  panel.open = false
  panel.expanded = false
}

export const panelSlice = createSlice({
  name: 'panel',
  initialState,
  reducers: {
    /** One tab per file: a file that is open already goes to the new place. */
    fileShown(state, action: PayloadAction<{ chat: string; file: PanelFile; place: PanelPlace | null }>) {
      const { chat, file, place } = action.payload
      const panel = panelOf(state, chat)
      const tab = panel.tabs.find((candidate) => candidate.key === file.id)
      if (tab === undefined) {
        addTab(panel, { ...newTab(state.nextId++, file.id), file, steps: [{ place }], asked: 1 })
      } else {
        if (place !== null && !samePlace(place, tab.steps[tab.step].place)) {
          tab.steps = [...tab.steps.slice(0, tab.step + 1), { place }]
          tab.step += 1
        }
        tab.asked += 1
      }
      panel.active = file.id
      panel.open = true
    },
    /** Opens an address in the page tab with this key, or in a new tab; null: an empty tab. */
    pageOpened(state, action: PayloadAction<{ chat: string; url: string | null; key?: string }>) {
      const { chat, url, key } = action.payload
      const opened = url ?? ''
      if (key !== undefined) {
        const panel = state.chats[chat]
        const tab = panel?.tabs.find((candidate) => candidate.key === key)
        if (panel && tab?.page) goTo(panel, tab, tab.page, opened)
        return
      }
      addPage(state, panelOf(state, chat), opened)
    },
    /** The page tab that has this address, fragment aside, goes there; else a new one. */
    pageShown(state, action: PayloadAction<{ chat: string; url: string }>) {
      const { chat, url } = action.payload
      const panel = panelOf(state, chat)
      const address = withoutFragment(url)
      const tab =
        panel.tabs.find(({ page }) => page && withoutFragment(page.url) === address) ??
        panel.tabs.find(({ page }) => page && withoutFragment(page.opened) === address)
      if (tab?.page) goTo(panel, tab, tab.page, url)
      else addPage(state, panel, url)
    },
    /** What main says about a page, whichever chat has it. */
    pageChanged(state, action: PayloadAction<PageState>) {
      const { tab: id, ...said } = action.payload
      for (const { tabs } of Object.values(state.chats)) {
        const tab = tabs.find((candidate) => candidate.id === id)
        if (!tab?.page) continue
        // Another file starts at its top, not where the one before was left.
        if (said.url !== tab.page.url) tab.asked += 1
        Object.assign(tab.page, said)
      }
    },
    tabAdded(state, action: PayloadAction<{ chat: string }>) {
      showStart(state, panelOf(state, action.payload.chat))
    },
    tabSelected(state, action: PayloadAction<{ chat: string; key: string }>) {
      const panel = state.chats[action.payload.chat]
      if (panel?.tabs.some((tab) => tab.key === action.payload.key)) panel.active = action.payload.key
    },
    tabClosed(state, action: PayloadAction<{ chat: string; key: string }>) {
      const panel = state.chats[action.payload.chat]
      const at = panel?.tabs.findIndex((tab) => tab.key === action.payload.key) ?? -1
      if (panel === undefined || at < 0) return
      panel.tabs.splice(at, 1)
      if (panel.active === action.payload.key) {
        panel.active = panel.tabs[Math.min(at, panel.tabs.length - 1)]?.key ?? null
      }
      if (panel.tabs.length === 0) close(panel)
    },
    stepped(state, action: PayloadAction<{ chat: string; by: 1 | -1 }>) {
      const tab = activeTab(state.chats[action.payload.chat])
      if (tab?.steps[tab.step + action.payload.by] === undefined) return
      tab.step += action.payload.by
      tab.asked += 1
    },
    zoomed(state, action: PayloadAction<{ chat: string; key: string; zoom: number }>) {
      const { chat, key, zoom } = action.payload
      const tab = state.chats[chat]?.tabs.find((candidate) => candidate.key === key)
      if (!tab) return
      const { min, max } = zoomStepsOf(tab)
      tab.zoom = Math.min(max, Math.max(min, zoom))
    },
    pageMuted(state, action: PayloadAction<{ chat: string; key: string; muted: boolean }>) {
      const { chat, key, muted } = action.payload
      const page = state.chats[chat]?.tabs.find((candidate) => candidate.key === key)?.page
      if (page) page.muted = muted
    },
    pageSized(state, action: PayloadAction<{ chat: string; key: string; viewport: Viewport }>) {
      const { chat, key, viewport } = action.payload
      const page = state.chats[chat]?.tabs.find((candidate) => candidate.key === key)?.page
      if (page) page.viewport = viewport
    },
    reloaded(state, action: PayloadAction<{ chat: string; key: string }>) {
      const { chat, key } = action.payload
      const tab = state.chats[chat]?.tabs.find((candidate) => candidate.key === key)
      if (tab) tab.reloads += 1
    },
    panelToggled(state, action: PayloadAction<{ chat: string }>) {
      const panel = panelOf(state, action.payload.chat)
      if (panel.open) close(panel)
      else if (panel.tabs.length === 0) showStart(state, panel)
      else panel.open = true
    },
    /** The tabs stay for the next time. */
    panelClosed(state, action: PayloadAction<{ chat: string }>) {
      close(state.chats[action.payload.chat])
    },
    panelExpanded(state, action: PayloadAction<{ chat: string; expanded: boolean }>) {
      const panel = state.chats[action.payload.chat]
      if (panel?.open) panel.expanded = action.payload.expanded
    },
    panelResized(state, action: PayloadAction<number>) {
      state.width = action.payload
    },
    /** A new chat got its id. */
    panelMoved(state, action: PayloadAction<{ to: string }>) {
      const panel = state.chats[newChatKey]
      if (panel === undefined) return
      state.chats[action.payload.to] = panel
      delete state.chats[newChatKey]
    }
  },
  extraReducers: (builder) => {
    builder.addCase(coreEvent, (state, action) => {
      const event = action.payload
      if (event.type === 'chat.deleted') delete state.chats[event.data.chatId]
      else if (event.type === 'project.deleted') delete state.chats[projectPanelKey(event.data.projectId)]
    })
  }
})

declare module '@app/store/store' {
  interface LazySlices extends WithSlice<typeof panelSlice> {}
}

export const {
  fileShown,
  pageOpened,
  pageShown,
  pageChanged,
  tabAdded,
  tabSelected,
  tabClosed,
  stepped,
  zoomed,
  pageMuted,
  pageSized,
  reloaded,
  panelToggled,
  panelClosed,
  panelExpanded,
  panelResized,
  panelMoved
} = panelSlice.actions

export const selectChatPanel = (state: RootState, chat: string): ChatPanel =>
  state.panel?.chats[chat] ?? noPanel

export const selectChatPanels = (state: RootState): PanelState['chats'] => state.panel?.chats ?? noChats

export const selectPanelWidth = (state: RootState): number | null => state.panel?.width ?? null

/** The chat or the project's page on screen, as the panel's key for it. */
export const selectShownChat = ({ ui: { route } }: { ui: UiState }): string => {
  if (route.chatId) return route.chatId
  // A new chat in a project shares its panel with any other new chat.
  return route.projectId && !route.newChat ? projectPanelKey(route.projectId) : newChatKey
}

type PageTab = PanelTab & { page: PanelPage }

const pageTabs = (chats: PanelState['chats']): PageTab[] =>
  Object.values(chats).flatMap(({ tabs }) => tabs.filter((tab): tab is PageTab => tab.page !== null))

const pageIds = (chats: PanelState['chats']): number[] => pageTabs(chats).map(({ id }) => id)

/** The web pages of the chat on screen: those that may be heard. */
function shownPageIds(state: RootState): number[] {
  const chat = selectShownChat(state)
  return pageIds({ [chat]: selectChatPanel(state, chat) })
}

export function registerPanel(startListening: AppStartListening): void {
  panelSlice.injectInto(rootReducer)

  startListening({
    actionCreator: sidebarToggled,
    // Not async: the sidebar and the panel change in one frame.
    effect: (_action, api) => {
      if (!api.getOriginalState().ui.sidebarYields) return
      api.dispatch(panelClosed({ chat: selectShownChat(api.getState()) }))
    }
  })

  // Main's web pages follow the tabs. What main says about a refused call holds no address.
  startListening({
    predicate: (action) => pageOpened.match(action) || pageShown.match(action),
    effect: async (action, api) => {
      const { payload } = action as ReturnType<typeof pageOpened> | ReturnType<typeof pageShown>
      const { chat, url } = payload
      const { browser } = api.extra.platform
      const panel = selectChatPanel(api.getState(), chat)
      // pageShown, and pageOpened without a key, leave their tab the active one.
      const key = 'key' in payload ? payload.key : undefined
      const tab = panel.tabs.find((candidate) => candidate.key === (key ?? panel.active))
      if (!browser || !url || !tab?.page) return
      try {
        await browser.open(tab.id, url)
      } catch (error) {
        console.error('Could not open a page', error)
        showMessage({ text: "Couldn't open the page", error: true })
      }
    }
  })

  startListening({
    predicate: (_action, current, before) => selectChatPanels(current) !== selectChatPanels(before),
    effect: async (_action, api) => {
      const { browser } = api.extra.platform
      if (!browser) return
      const left = new Set(pageIds(selectChatPanels(api.getState())))
      const gone = pageIds(selectChatPanels(api.getOriginalState())).filter((id) => !left.has(id))
      const closed = gone.map((id) =>
        browser.close(id).catch((error: unknown) => console.error('Could not close a page', error))
      )
      await Promise.all(closed)
    }
  })

  // A new tab is not told: main has its defaults.
  startListening({
    predicate: (_action, current, before) => selectChatPanels(current) !== selectChatPanels(before),
    effect: async (_action, api) => {
      const { browser } = api.extra.platform
      if (!browser) return
      // By id: a new chat's tabs change their chat.
      const before = new Map(pageTabs(selectChatPanels(api.getOriginalState())).map((tab) => [tab.id, tab]))
      const told = pageTabs(selectChatPanels(api.getState())).flatMap(({ id, page, zoom }) => {
        const was = before.get(id)
        if (!was) return []
        return [
          page.muted !== was.page.muted && browser.setMuted(id, page.muted),
          zoom !== was.zoom && browser.setZoom(id, zoom),
          page.viewport !== was.page.viewport && browser.setViewport(id, page.viewport)
        ]
          .filter((call) => call !== false)
          .map((call) =>
            call.catch((error: unknown) => {
              console.error('Could not change a page', error)
              showMessage({ text: "Couldn't change the page", error: true })
            })
          )
      })
      await Promise.all(told)
    }
  })

  let heard: number[] = []
  startListening({
    predicate: (_action, current, before) =>
      selectShownChat(current) !== selectShownChat(before) ||
      selectChatPanels(current) !== selectChatPanels(before),
    effect: async (_action, api) => {
      const { browser } = api.extra.platform
      if (!browser) return
      // A new chat gets its id in two actions; between them its pages would fall silent.
      await Promise.resolve()
      const ids = shownPageIds(api.getState())
      if (ids.length === heard.length && ids.every((id, index) => id === heard[index])) return
      heard = ids
      await browser
        .audible(ids)
        .catch((error: unknown) => console.error('Could not choose the pages to be heard', error))
    }
  })
}
