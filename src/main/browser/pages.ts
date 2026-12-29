// The open web pages of the side panel: one view for each tab, laid over or under the app's layer. Pages are treated as
// hostile: they get no preload and no Node, may go to web addresses only, and are drawn below the app's own bars.
// Nothing here logs an address or a title.
import type {
  Event,
  Input,
  NavigationEntry,
  Rectangle,
  Session,
  WebContents,
  WebContentsView,
  WebPreferences
} from 'electron'
import {
  viewportSizes,
  type AppShortcut,
  type KeepCookies,
  type NewTab,
  type PageFailure,
  type PageRect,
  type PageState,
  type Viewport
} from '../../shared/browser'
import type { ZoomAction } from '../../shared/ipc'
import { isPageUrl, looksLocal, shownAddress } from '../../shared/webAddress'
import { clearLayer } from '../theme'
import type { AppWindow } from '../window'
import { zoomKey } from '../zoom'
import { pageKey } from './pageKeys'
import { createPopupTurn } from './popupTurn'
import type { BrowserSession } from './session'
import type { AnsweredFile } from './webFile'

export const maxPages = 10

/** The title bar's 40px and the panel's toolbar of 38px: a page never covers them, so it can't pose as the app. */
const barsHeight = 78
const maxTitleLength = 200
const captureLimitMs = 5000
const closeLimitMs = 2000
/** Files whose bytes are held, over all tabs; the others are loaded again when they are shown. */
const maxHeldFiles = 3

export interface Pages {
  /** Loads the address in the tab's page, made if needed, and gives it the focus once it is placed. */
  open(tab: number, url: string): Promise<void>
  /** Shows this page, and only this one, at this place of the window. */
  place(tab: number, rect: PageRect): void
  hide(): void
  /** Something of the app lies over the page: the page goes under the app's layer. */
  cover(on: boolean): void
  close(tab: number): void
  closeAll(): void
  back(tab: number): void
  forward(tab: number): void
  reload(tab: number): void
  stop(tab: number): void
  /** The pages that may be heard. */
  audible(tabs: readonly number[]): void
  setMuted(tab: number, muted: boolean): void
  setZoom(tab: number, factor: number): void
  setViewport(tab: number, viewport: Viewport): void
  /** The app has another zoom, and so has every page that fills its place. */
  appZoomed(): void
  /** What is visible of the page on screen, as a PNG. Rejects for every other tab, and after 5 s without an answer. */
  capture(tab: number): Promise<Buffer>
  /** BrowserSession.use and .clear, with every page put away meanwhile. */
  keepCookies(keep: KeepCookies): Promise<void>
  clearData(): Promise<void>
  /** For *Open in your browser*; null for a tab without a page. */
  addressOf(tab: number): string | null
  /** The page of the session's onFile. */
  fileAnswered(contentsId: number, file: AnsweredFile): void
  /** The bytes of the file the tab's address answered with. Rejects for a tab without one, or when it can't be loaded. */
  readFile(tab: number): Promise<ArrayBuffer>
}

interface PagesDeps {
  appWindow: AppWindow
  session: BrowserSession
  makeView(): WebContentsView
  /** Loads the file again, through the session's way out. */
  readFile(file: AnsweredFile, signal: AbortSignal): Promise<ArrayBuffer>
  onState(state: PageState): void
  onNewTab(opened: NewTab): void
  /** One of the app's shortcuts was pressed in a page; the app has the focus by then. */
  onShortcut(keys: AppShortcut): void
  /** One of the app's zoom keys was pressed in a page. */
  onZoom(action: ZoomAction): void
  /** e2e runs: neither a page nor the app ever takes the focus. */
  quiet: boolean
  now?: () => number
}

interface Page {
  tab: number
  /** null while the page is put away. */
  view: WebContentsView | null
  /** The view has a page that runs. Without one, asking for device emulation ends the whole app (Electron 45). */
  running: boolean
  muted: boolean
  zoom: number
  viewport: Viewport
  /** The Back and Forward list of a page that was put away, until its next load restores it. */
  saved: { entries: NavigationEntry[]; index: number } | null
  /** The address asked for that hasn't arrived yet. */
  wanted: string | null
  failure: Failure | null
  /** What a failure of the kind `file` is about. */
  file: PageFile | null
  /** Goes up with every load asked for, so an older one that was still waiting does nothing more. */
  asked: number
  /** Which open or placing was the last: the page with the lowest number is put away first. */
  used: number
  focusWhenPlaced: boolean
  sent: PageState | null
  /** The UI dropped the failure it was told when it asked for an address: the next state is told even if it is the same. */
  tellAgain: boolean
}

interface PageFile {
  answered: AnsweredFile
  /** Null until it is asked for, and once it isn't held any more. */
  bytes: Promise<ArrayBuffer> | null
  /** Ends the loading. */
  leaving: AbortController
}

interface Failure {
  kind: PageFailure
  url: string
  /** The page from before is still in the view; otherwise Chromium's empty error page took its place. */
  keptPage: boolean
}

/** The preferences of a page's view. */
export function pagePreferences(session: Session): WebPreferences {
  return {
    session,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    webviewTag: false,
    webSecurity: true,
    plugins: false,
    disableDialogs: true,
    focusOnNavigation: false,
    spellcheck: false
  }
}

export function createPages(deps: PagesDeps): Pages {
  const { appWindow, session, now = () => performance.now() } = deps
  const pages = new Map<number, Page>()
  let placed: { page: Page; view: WebContentsView; bounds: Rectangle } | null = null
  let covered = false
  let heard = new Set<number>()
  let uses = 0
  /** The pages' data is being moved or deleted: no view is made and nothing loads until that is done. */
  let paused = false
  /** Which page to show where after the pause. */
  let kept: { tab: number; rect: PageRect } | null = null
  /** The last move or deletion of data asked for. It never rejects. */
  let lastChange = Promise.resolve()
  /** Views that were closed but are not gone yet. */
  const closing = new Set<Promise<void>>()
  /** The files that were asked for, the last one at the end. */
  let held: PageFile[] = []

  /** Tells the UI how the page is now, unless it knows. */
  const report = (page: Page): void => {
    const state = stateOf(page)
    if (page.sent && !page.tellAgain && isSameState(page.sent, state)) return
    page.sent = state
    page.tellAgain = false
    deps.onState(state)
  }

  const letGo = (file: PageFile): void => {
    file.leaving.abort()
    file.leaving = new AbortController()
    file.bytes = null
    held = held.filter((other) => other !== file)
  }

  const dropFile = (page: Page): void => {
    if (page.file) letGo(page.file)
    page.file = null
  }

  const clearFailure = (page: Page): void => {
    page.failure = null
    dropFile(page)
  }

  const readFile = async (file: PageFile): Promise<ArrayBuffer> => {
    const { signal } = file.leaving
    // The pages' data may be on its way to another session.
    await lastChange
    await session.connect()
    signal.throwIfAborted()
    return deps.readFile(file.answered, signal)
  }

  const fail = (page: Page, failure: Failure): void => {
    if (failure.kind !== 'file') dropFile(page)
    page.failure = failure
    page.wanted = null
    report(page)
  }

  /** Makes the page's view; puts another page away first when that would be one too many. */
  const makeView = (page: Page): WebContentsView => {
    const loaded = [...pages.values()].filter((other) => other.view)
    if (loaded.length >= maxPages) {
      const [oldest] = loaded.filter((other) => other !== placed?.page).sort((a, b) => a.used - b.used)
      if (oldest) putAway(oldest)
    }
    const view = deps.makeView()
    page.view = view
    page.running = false
    // By itself Chromium shares the zoom between all pages of one site.
    view.webContents.setZoomMode('isolated')
    applyZoom(page)
    applySound(page)
    guard(page, view.webContents)
    watch(page, view)
    return view
  }

  const applySound = ({ tab, view, muted }: Page): void =>
    view?.webContents.setAudioMuted(muted || !heard.has(tab))

  /** A device's size is zoomed by its tab alone: its box grows with the app, and the page is scaled to the box. */
  const applyZoom = ({ view, zoom, viewport }: Page): void =>
    view?.webContents.setZoomFactor(
      viewport === 'responsive' ? zoom * appWindow.contents.getZoomFactor() : zoom
    )

  /** Lays the placed page out for its viewport, scaled to its place. Chromium forgets it at every load. */
  const applyViewport = ({ tab, view, running, viewport }: Page): void => {
    if (!view || !running || viewport === 'responsive' || placed?.page.tab !== tab) return
    const viewSize = viewportSizes[viewport]
    const { width, height } = placed.bounds
    view.webContents.enableDeviceEmulation({
      screenPosition: 'desktop',
      screenSize: { width: 0, height: 0 },
      viewPosition: { x: 0, y: 0 },
      deviceScaleFactor: 0,
      viewSize: { ...viewSize },
      scale: Math.max(width / viewSize.width, height / viewSize.height)
    })
  }

  const putAway = (page: Page): void => {
    const { view } = page
    if (!view) return
    const history = view.webContents.navigationHistory
    page.saved ??= { entries: history.getAllEntries(), index: history.getActiveIndex() }
    // What was on its way, or failed with nothing before it, isn't in that list.
    if (page.saved.entries.length === 0) page.wanted ??= page.failure?.url ?? null
    page.asked++
    page.focusWhenPlaced = false
    page.view = null
    end(view)
    report(page)
  }

  /** Doesn't ask the page, and ends a hung one too. */
  const end = ({ webContents }: WebContentsView): void => {
    const gone = new Promise<void>((resolve) => webContents.once('destroyed', () => resolve()))
    closing.add(gone)
    void gone.then(() => closing.delete(gone))
    webContents.close()
  }

  /** Leaves a page that is put away only its address, and its title if it was there. */
  const forgetHistory = (page: Page): void => {
    const { saved, failure } = page
    const entry = saved?.entries[saved.index]
    page.wanted = page.wanted || failure?.url || null
    page.saved = {
      // Not the entry itself: its pageState holds what was typed into the page.
      entries: entry && !page.wanted ? [{ url: entry.url, title: entry.title }] : [],
      index: 0
    }
    report(page)
  }

  /** Runs `change` on the session while no page is open, after the changes asked for before it. */
  const whilePaused = (change: () => Promise<void>, afterPutAway?: (page: Page) => void): Promise<void> => {
    const done = lastChange.then(async () => {
      paused = true
      kept = placed && { tab: placed.page.tab, rect: placed.bounds }
      hide()
      try {
        for (const page of pages.values()) {
          putAway(page)
          if (page.file) letGo(page.file)
          afterPutAway?.(page)
        }
        await within(Promise.all(closing), closeLimitMs).catch(ignore)
        await change()
      } finally {
        paused = false
        const shown = kept
        kept = null
        if (shown) pageCalls.place(shown.tab, shown.rect)
      }
    })
    lastChange = done.catch(ignore)
    return done
  }

  /** What a page may do: only its rules are here, the session refuses the rest. */
  const guard = (page: Page, contents: WebContents): void => {
    const turn = createPopupTurn(now)
    const keepOnWeb = (event: Event<{ url: string; isMainFrame: boolean }>): void => {
      const inFrame = !event.isMainFrame && /^(about|data|blob):/i.test(event.url)
      if (!inFrame && !isPageUrl(event.url)) event.preventDefault()
    }
    contents.on('will-navigate', keepOnWeb)
    contents.on('will-frame-navigate', keepOnWeb)
    contents.on('will-redirect', keepOnWeb)
    contents.on('input-event', (_event, { type }) => turn.input(type))
    contents.setWindowOpenHandler(({ url }) => {
      if (isPageUrl(url) && turn.take()) deps.onNewTab({ tab: page.tab, url })
      return { action: 'deny' }
    })
    // Prevented, the page's "are you sure you want to leave" is ignored.
    contents.on('will-prevent-unload', (event) => event.preventDefault())
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.on('select-client-certificate', (event, _url, _certificates, callback) => {
      event.preventDefault()
      // Without an argument the page goes on without a certificate; the type leaves that out, and undefined throws.
      ;(callback as () => void)()
    })
    contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  }

  const watch = (page: Page, view: WebContentsView): void => {
    const contents = view.webContents
    /** Events of a view that was closed or put away meanwhile say nothing about the page any more. */
    const whileOpen =
      <Args extends unknown[]>(listener: (...args: Args) => void) =>
      (...args: Args): void => {
        if (page.view === view) listener(...args)
      }
    const changed = whileOpen(() => report(page))
    const arrived = (): void => {
      page.wanted = null
      report(page)
    }

    contents.on('did-start-loading', changed)
    contents.on('did-stop-loading', changed)
    contents.on('page-title-updated', changed)
    contents.on(
      'did-navigate',
      whileOpen(() => {
        page.running = true
        applyZoom(page)
        applyViewport(page)
        arrived()
      })
    )
    contents.on(
      'did-navigate-in-page',
      whileOpen((_event: Event, _url: string, isMainFrame: boolean) => {
        if (isMainFrame) arrived()
      })
    )
    // Not did-start-loading: a frame of the page that is still there may load at any time.
    contents.on(
      'did-start-navigation',
      whileOpen(({ isMainFrame, isSameDocument }: { isMainFrame: boolean; isSameDocument: boolean }) => {
        if (!isMainFrame || isSameDocument || !page.failure) return
        clearFailure(page)
        report(page)
      })
    )
    contents.on(
      'did-fail-load',
      whileOpen((_event: Event, code: number, _text: string, url: string, isMainFrame: boolean) => {
        if (!isMainFrame || code === aborted) return
        if (code === blockedByClient && page.failure?.kind === 'file') {
          // A cancelled answer, unlike a cancelled download, puts an error page in the view.
          fail(page, { ...page.failure, keptPage: false })
          return
        }
        const isCertificate = code <= -200 && code >= -299
        const kind = isCertificate ? 'certificate' : looksLocal(url) ? 'local' : 'unreachable'
        fail(page, { kind, url, keptPage: false })
      })
    )
    contents.on(
      'render-process-gone',
      whileOpen((_event: Event, { reason }: { reason: string }) => {
        page.running = false
        if (reason === 'clean-exit') return
        fail(page, { kind: 'crashed', url: page.wanted ?? contents.getURL(), keptPage: false })
      })
    )
    contents.on(
      'before-input-event',
      whileOpen((event: Event, input: Input) => {
        // Before the page's own keys, and prevented, so no page can take them.
        const zoom = zoomKey(input)
        if (zoom) {
          event.preventDefault()
          deps.onZoom(zoom)
          return
        }
        const keys = pageKey(input)
        if (!keys) return
        event.preventDefault()
        if ('page' in keys) {
          pageCalls[keys.page](page.tab)
          return
        }
        // What the shortcut opens is for typing in.
        if (!deps.quiet) appWindow.contents.focus()
        deps.onShortcut(keys.app)
      })
    )
    // A page can close itself (`window.close()`), and any call to its contents would throw from then on.
    contents.on(
      'destroyed',
      whileOpen(() => {
        const url = page.sent?.url ?? ''
        if (placed?.page === page) hide()
        page.view = null
        page.asked++
        page.saved = { entries: [], index: 0 }
        fail(page, { kind: 'crashed', url, keptPage: false })
        page.wanted = url
      })
    )
    contents.on(
      'dom-ready',
      whileOpen(() => {
        // The first page of a new view misses the zoom set until here.
        applyZoom(page)
        // The passage a page was opened at isn't marked, as in files. It fails only when the page is gone again.
        contents.insertCSS(passageStyle).catch(() => undefined)
      })
    )
  }

  /** Runs `act` on the page's contents once the way out is open, unless something else was asked for meanwhile. */
  const load = async (page: Page, url: string, act: (contents: WebContents) => void): Promise<void> => {
    const asked = ++page.asked
    page.wanted = url
    if (paused) return
    const view = page.view ?? makeView(page)
    try {
      await session.connect()
    } catch {
      if (asked === page.asked) fail(page, { kind: 'unreachable', url, keptPage: true })
      return
    }
    if (asked !== page.asked) return
    clearFailure(page)
    act(view.webContents)
  }

  /** Both `loadURL` and `restore` reject when the page fails; did-fail-load has told it then. */
  const ignore = (): void => undefined

  const restore = (page: Page, contents: WebContents, offset: number): boolean => {
    const { saved } = page
    page.saved = null
    if (!saved || saved.entries.length === 0) return false
    contents.navigationHistory.restore({ entries: saved.entries, index: saved.index + offset }).catch(ignore)
    return true
  }

  const loadAddress = (page: Page, url: string): Promise<void> =>
    load(page, url, (contents) => {
      restore(page, contents, 0)
      contents.loadURL(url).catch(ignore)
    })

  /** Goes along the Back and Forward list; 0 loads the page that is there again. */
  const go = (page: Page, offset: -1 | 0 | 1): void => {
    const history = page.view?.webContents.navigationHistory
    const { entries, index } = page.saved ?? {
      entries: history?.getAllEntries() ?? [],
      index: history?.getActiveIndex() ?? 0
    }
    const target = entries[index + offset]
    if (!target) return
    void load(page, target.url, (contents) => {
      if (restore(page, contents, offset)) return
      if (offset === 0) contents.reload()
      else if (offset < 0) contents.navigationHistory.goBack()
      else contents.navigationHistory.goForward()
    })
  }

  /** A page that was put away loads again: the address that was on its way, or the one it was at. */
  const bringBack = (page: Page): void => {
    if (page.wanted) void loadAddress(page, page.wanted)
    else go(page, 0)
  }

  /** Puts the page's view right over or right under the app's layer. Only the page moves, so the app keeps its focus. */
  const layer = (view: WebContentsView): void => {
    const { contentView } = appWindow.window
    if (covered) contentView.addChildView(view, 0)
    else contentView.addChildView(view)
  }

  const hide = (): void => {
    if (!placed) return
    const { view } = placed
    placed = null
    // The pages are closed after the window too.
    if (appWindow.window.isDestroyed()) return
    clearLayer(appWindow.view, false)
    appWindow.window.contentView.removeChildView(view)
  }

  const focus = (page: Page): void => {
    page.focusWhenPlaced = false
    if (!deps.quiet) page.view?.webContents.focus()
  }

  const drop = (page: Page): void => {
    if (placed?.page === page) hide()
    pages.delete(page.tab)
    dropFile(page)
    page.asked++
    const { view } = page
    page.view = null
    if (view) end(view)
  }

  const disconnect = (): void => void session.disconnect().catch(ignore)

  const pageCalls: Pages = {
    async open(tab, url) {
      if (!isPageUrl(url)) return
      let page = pages.get(tab)
      if (!page) {
        page = newPage(tab)
        pages.set(tab, page)
      }
      page.used = ++uses
      if (placed?.page === page) focus(page)
      else page.focusWhenPlaced = true
      page.tellAgain = true
      await loadAddress(page, url)
    },

    place(tab, rect) {
      if (paused) {
        kept = { tab, rect }
        return
      }
      const page = pages.get(tab)
      const bounds = placeInWindow(
        rect,
        appWindow.window.contentView.getBounds(),
        appWindow.contents.getZoomFactor()
      )
      if (!page || !bounds) return hide()
      if (placed?.page === page && isSamePlace(placed.bounds, bounds)) return
      page.used = ++uses
      if (!page.view) bringBack(page)
      const view = page.view ?? makeView(page)
      view.setBounds(bounds)
      if (placed?.page !== page) {
        if (placed) appWindow.window.contentView.removeChildView(placed.view)
        layer(view)
        clearLayer(appWindow.view, true)
      }
      placed = { page, view, bounds }
      applyViewport(page)
      if (page.focusWhenPlaced) focus(page)
    },

    hide() {
      kept = null
      hide()
    },

    cover(on) {
      if (covered === on) return
      covered = on
      if (placed) layer(placed.view)
    },

    close(tab) {
      const page = pages.get(tab)
      if (!page) return
      if (kept?.tab === tab) kept = null
      drop(page)
      if (pages.size === 0) disconnect()
    },

    closeAll() {
      // Said by the window that is gone or starts over: the next one covers nothing, and its tab numbers are others.
      covered = false
      kept = null
      heard = new Set()
      if (pages.size === 0) return
      for (const page of [...pages.values()]) drop(page)
      disconnect()
    },

    back(tab) {
      const page = pages.get(tab)
      if (!page || paused) return
      // The page to go back to never left the view.
      if (page.failure?.keptPage && !page.saved) {
        if (!hasOldPage(page)) return
        clearFailure(page)
        report(page)
        return
      }
      go(page, page.failure?.keptPage ? 0 : -1)
    },

    forward(tab) {
      const page = pages.get(tab)
      if (page && !paused) go(page, 1)
    },

    reload(tab) {
      const page = pages.get(tab)
      if (!page || paused) return
      const { failure } = page
      // One that crashed before it had an address has nothing to load again but the address asked for.
      if (failure && (failure.kind !== 'crashed' || !hasOldPage(page))) void loadAddress(page, failure.url)
      else if (!page.view) bringBack(page)
      else go(page, 0)
    },

    stop(tab) {
      const page = pages.get(tab)
      if (!page) return
      page.asked++
      page.wanted = null
      page.view?.webContents.stop()
    },

    audible(tabs) {
      heard = new Set(tabs)
      for (const page of pages.values()) applySound(page)
    },

    setMuted(tab, muted) {
      const page = pages.get(tab)
      if (!page) return
      page.muted = muted
      applySound(page)
    },

    setZoom(tab, factor) {
      const page = pages.get(tab)
      if (!page) return
      page.zoom = factor
      applyZoom(page)
    },

    setViewport(tab, viewport) {
      const page = pages.get(tab)
      if (!page) return
      page.viewport = viewport
      applyZoom(page)
      if (viewport !== 'responsive') applyViewport(page)
      else if (page.running) page.view?.webContents.disableDeviceEmulation()
    },

    appZoomed() {
      for (const page of pages.values()) applyZoom(page)
    },

    async capture(tab) {
      // The view of another tab isn't in the window, and Electron would never answer.
      if (placed?.page.tab !== tab) throw new Error('The page is not on screen')
      const image = await within(placed.view.webContents.capturePage(), captureLimitMs)
      if (image.isEmpty()) throw new Error('The picture is empty')
      return image.toPNG()
    },

    keepCookies: (keep) => whilePaused(() => session.use(keep)),

    clearData: () => whilePaused(() => session.clear(), forgetHistory),

    addressOf(tab) {
      const page = pages.get(tab)
      if (!page) return null
      const url = addressIn(page)
      return isPageUrl(url) ? url : null
    },

    fileAnswered(contentsId, answered) {
      const page = [...pages.values()].find(({ view }) => view?.webContents.id === contentsId)
      if (!page) return
      dropFile(page)
      page.file = { answered, bytes: null, leaving: new AbortController() }
      fail(page, { kind: 'file', url: answered.url, keptPage: true })
    },

    async readFile(tab) {
      const file = pages.get(tab)?.file
      if (!file) throw new Error('There is no file')
      held = [...held.filter((other) => other !== file), file]
      const [oldest] = held
      if (oldest && held.length > maxHeldFiles) letGo(oldest)
      if (file.bytes) return file.bytes
      const bytes = readFile(file)
      file.bytes = bytes
      return bytes.catch((error: unknown) => {
        // The next one to ask tries again.
        if (file.bytes === bytes) file.bytes = null
        throw error
      })
    }
  }
  return pageCalls
}

/** Chromium's error for a load that was stopped or replaced by another. */
const aborted = -3
/** The one for an answer the session cancelled. */
const blockedByClient = -20

const passageStyle = '::target-text { background-color: transparent; color: inherit }'

function newPage(tab: number): Page {
  return {
    tab,
    view: null,
    running: false,
    muted: false,
    zoom: 1,
    viewport: 'responsive',
    saved: null,
    wanted: null,
    failure: null,
    file: null,
    asked: 0,
    used: 0,
    focusWhenPlaced: false,
    sent: null,
    tellAgain: false
  }
}

function stateOf(page: Page): PageState {
  const { tab, view, saved, failure, file } = page
  const contents = view?.webContents
  const history = contents?.navigationHistory
  const title = saved ? saved.entries[saved.index]?.title : contents?.getTitle()
  return {
    tab,
    url: shownAddress(addressIn(page)),
    // A page that failed has none; the view's is the old page's, or made up from the address.
    title: oneLine((file ? file.answered.name : failure && failure.kind !== 'crashed' ? '' : title) ?? ''),
    loading: contents?.isLoading() ?? false,
    canGoBack: failure?.keptPage
      ? hasOldPage(page)
      : saved
        ? saved.index > 0
        : (history?.canGoBack() ?? false),
    canGoForward: saved ? saved.index < saved.entries.length - 1 : (history?.canGoForward() ?? false),
    failure: failure?.kind ?? null
  }
}

/** The address of the page that failed, or else of the one that is there. While a new one loads that is the old one. */
function addressIn({ view, saved, failure }: Page): string {
  if (failure) return failure.url
  return (saved ? saved.entries[saved.index]?.url : view?.webContents.getURL()) ?? ''
}

/** Whether there is a page under a failure that left the view as it was. */
function hasOldPage({ view, saved }: Page): boolean {
  return saved ? saved.entries.length > 0 : !!view?.webContents.getURL()
}

function oneLine(title: string): string {
  return title
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
    .slice(0, maxTitleLength)
}

function isSameState(a: PageState, b: PageState): boolean {
  return (Object.keys(b) as (keyof PageState)[]).every((key) => a[key] === b[key])
}

/** What `promise` gives, unless that takes longer. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('It took too long')), ms)
  })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/**
 * The rectangle, given in the app's px, in whole pixels of the window: cut to the window and to below the app's bars;
 * null when nothing is left of it.
 */
function placeInWindow(
  { x, y, width, height }: PageRect,
  content: Rectangle,
  zoom: number
): Rectangle | null {
  const left = Math.max(Math.round(x * zoom), 0)
  const top = Math.max(Math.round(y * zoom), Math.round(barsHeight * zoom))
  const right = Math.min(Math.round((x + width) * zoom), content.width)
  const bottom = Math.min(Math.round((y + height) * zoom), content.height)
  // Written so that numbers that aren't any hide it too.
  if (!(right - left >= 1 && bottom - top >= 1)) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function isSamePlace(a: Rectangle, b: Rectangle): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}
