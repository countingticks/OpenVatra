// @vitest-environment node
import { EventEmitter } from 'node:events'
import {
  nativeTheme,
  type NavigationEntry,
  type Parameters,
  type Rectangle,
  type Session,
  type WebContentsView
} from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnsweredFile } from '../../../src/main/browser/webFile'
import { createPages, maxPages, pagePreferences, type Pages } from '../../../src/main/browser/pages'
import { createBrowserSession } from '../../../src/main/browser/session'
import type { RelayClient } from '../../../src/main/core/relayClient'
import { followThemeBackground } from '../../../src/main/theme'
import type { AppWindow } from '../../../src/main/window'
import type { AppShortcut, KeepCookies, PageState } from '../../../src/shared/browser'
import type { ZoomAction } from '../../../src/shared/ipc'
import { createFakeSession, type FakeSession } from '../fakeSession'

// Electron isn't there in a unit test; the theme's background needs this much of it.
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return { nativeTheme: Object.assign(new EventEmitter(), { shouldUseDarkColors: false }) }
})

afterEach(() => void nativeTheme.removeAllListeners())

const clear = '#00000000'
const white = '#FFFFFF'

/** What Electron hands to a guard, and whether it was prevented. */
function guardEvent(url = '', isMainFrame = true): { url: string; isMainFrame: boolean; prevented: boolean } {
  const event = { url, isMainFrame, prevented: false, preventDefault: () => void (event.prevented = true) }
  return event
}

let nextId = 1

/** A page's contents: loads wait until the test lets them arrive or fail, as a page's would. */
class FakeContents extends EventEmitter {
  id = nextId++
  entries: NavigationEntry[] = []
  index = 0
  /** Every load asked for: an address, `back`, `forward`, `reload` or `restore <index>`. */
  asked: string[] = []
  loading = false
  muted = false
  closed = false
  focused = 0
  stopped = 0
  css: string[] = []
  webRtc = ''
  /** Every zoom set, and the mode before the first. */
  zooms: (string | number)[] = []
  /** Every emulation asked for: the page's size and its scale, or `off`. */
  emulated: ({ width: number; height: number; scale: number } | 'off')[] = []
  capturePage = vi.fn(async () => ({ isEmpty: (): boolean => false, toPNG: () => Buffer.from('png') }))
  windowOpen: (details: { url: string }) => { action: string } = () => ({ action: 'allow' })

  navigationHistory = {
    getAllEntries: () => [...this.entries],
    getActiveIndex: () => this.index,
    canGoBack: () => this.index > 0,
    canGoForward: () => this.index < this.entries.length - 1,
    goBack: () => this.ask('back'),
    goForward: () => this.ask('forward'),
    restore: async ({ entries, index }: { entries: NavigationEntry[]; index: number }) => {
      this.entries = [...entries]
      this.index = index
      this.ask(`restore ${index}`)
    }
  }

  private ask(what: string): void {
    this.asked.push(what)
    this.loading = true
    this.emit('did-start-loading')
    this.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
  }

  loadURL = async (url: string): Promise<void> => this.ask(url)
  reload = (): void => this.ask('reload')
  stop = (): void => void this.stopped++
  getURL = (): string => this.entries[this.index]?.url ?? ''
  getTitle = (): string => this.entries[this.index]?.title ?? ''
  isLoading = (): boolean => this.loading
  setAudioMuted = (muted: boolean): void => void (this.muted = muted)
  setZoomMode = (mode: string): void => void this.zooms.push(mode)
  setZoomFactor = (factor: number): void => void this.zooms.push(factor)
  /** The zoom of the app's page, set by a test. */
  zoomFactor = 1
  getZoomFactor = (): number => this.zoomFactor
  /** Whether a page runs in it. */
  running = false
  private emulate(what: FakeContents['emulated'][number]): void {
    // Electron itself would end here, and the app with it.
    if (!this.running) throw new Error('No page runs in this view')
    this.emulated.push(what)
  }
  enableDeviceEmulation = ({ viewSize, scale }: Parameters): void => this.emulate({ ...viewSize, scale })
  disableDeviceEmulation = (): void => this.emulate('off')
  focus = (): void => void this.focused++
  /** Set by a test: the view never says that it is gone. */
  hangs = false
  gone = false
  close = (): void => {
    this.closed = true
    if (this.hangs) return
    setImmediate(() => {
      this.gone = true
      this.emit('destroyed')
    })
  }
  insertCSS = async (css: string): Promise<string> => {
    this.css.push(css)
    return 'key'
  }
  setWindowOpenHandler = (handler: FakeContents['windowOpen']): void => void (this.windowOpen = handler)
  setWebRTCIPHandlingPolicy = (policy: string): void => void (this.webRtc = policy)

  private commit(url: string, title: string): void {
    this.entries = [...this.entries.slice(0, this.index + 1), { url, title }]
    this.index = this.entries.length - 1
  }

  private settle(): void {
    this.loading = false
    this.emit('did-stop-loading')
  }

  /** The page asked for replaces the one that was there. */
  arrive(url: string, title = 'A page'): void {
    this.commit(url, title)
    this.running = true
    this.emit('did-navigate', {}, url)
    this.emit('dom-ready')
    this.settle()
  }

  /** The load fails; Chromium puts an error page with that address in the view. */
  fail(code: number, url: string): void {
    this.commit(url, url)
    this.emit('did-fail-load', {}, code, 'ERR', url, true)
    this.settle()
  }

  /** The page's title is another now. */
  retitle(title: string): void {
    const entry = this.entries[this.index]
    if (entry) entry.title = title
    this.emit('page-title-updated')
  }
}

class FakeView {
  webContents = new FakeContents()
  bounds: Rectangle | null = null
  setBounds = (bounds: Rectangle): void => void (this.bounds = bounds)
}

type ReadFile = (file: AnsweredFile, signal: AbortSignal) => Promise<ArrayBuffer>

interface Setup {
  pages: Pages
  /** The views made so far, in order. */
  views: FakeView[]
  sessions: Record<KeepCookies, FakeSession>
  /** The contents of the view made as the nth, from 0. */
  contents(nth?: number): FakeContents
  /** The app's view (`app`) and the pages' (their place in `views`), from the lowest. */
  layers(): (number | 'app')[]
  background(): string | undefined
  states: PageState[]
  /** The session in use when each view was made. */
  madeIn: Session[]
  readFile: ReturnType<typeof vi.fn<ReadFile>>
  onNewTab: ReturnType<typeof vi.fn<(opened: { tab: number; url: string }) => void>>
  onShortcut: ReturnType<typeof vi.fn<(keys: AppShortcut) => void>>
  onZoom: ReturnType<typeof vi.fn<(action: ZoomAction) => void>>
  /** The app's own page. */
  app: FakeContents
  start: ReturnType<typeof vi.fn<RelayClient['start']>>
  stop: ReturnType<typeof vi.fn<RelayClient['stop']>>
  forget(): void
  wait(ms: number): void
  destroyWindow(): void
  /** Opens the address and lets it arrive. */
  opened(tab: number, url: string, title?: string): Promise<FakeContents>
}

function setup({ quiet = false, height = 700 } = {}): Setup {
  const views: FakeView[] = []
  const states: PageState[] = []
  const madeIn: Session[] = []
  const appView = {
    background: white,
    setBackgroundColor: (color: string) => void (appView.background = color)
  }
  const children: unknown[] = [appView]
  let destroyed = false
  const window = Object.assign(new EventEmitter(), {
    isDestroyed: () => destroyed,
    setBackgroundColor: () => undefined,
    contentView: {
      getBounds: () => ({ x: 0, y: 0, width: 1000, height }),
      // As Electron: a view that is there already moves.
      addChildView: (view: unknown, index?: number) => {
        if (children.includes(view)) children.splice(children.indexOf(view), 1)
        children.splice(index ?? children.length, 0, view)
      },
      removeChildView: (view: unknown) => void children.splice(children.indexOf(view), 1)
    }
  })
  const app = new FakeContents()
  const appWindow = { window, view: appView, contents: app } as unknown as AppWindow
  followThemeBackground(appWindow)

  const start = vi.fn<RelayClient['start']>(async () => ({ port: 5001, password: 'pw' }))
  const stop = vi.fn<RelayClient['stop']>(async () => undefined)
  const sessions = { quit: createFakeSession(), clear: createFakeSession() }
  const session = createBrowserSession({
    keep: 'quit',
    makeSession: (keep) => sessions[keep].session,
    relay: { start, stop },
    userAgent: 'Mozilla/5.0',
    onFile: () => undefined
  })
  const onNewTab = vi.fn<(opened: { tab: number; url: string }) => void>()
  const onShortcut = vi.fn<(keys: AppShortcut) => void>()
  const onZoom = vi.fn<(action: ZoomAction) => void>()
  const readFile = vi.fn<ReadFile>(async () => new ArrayBuffer(3))
  let time = 5000
  const pages = createPages({
    appWindow,
    session,
    makeView: () => {
      madeIn.push(session.session)
      const view = new FakeView()
      views.push(view)
      return view as unknown as WebContentsView
    },
    onState: (state) => states.push(state),
    readFile,
    onNewTab,
    onShortcut,
    onZoom,
    quiet,
    now: () => time
  })
  const contents = (nth = 0): FakeContents => {
    const view = views[nth]
    if (!view) throw new Error(`There is no view ${nth}`)
    return view.webContents
  }
  return {
    pages,
    views,
    sessions,
    contents,
    layers: () => children.map((view) => (view === appView ? 'app' : views.indexOf(view as FakeView))),
    background: () => appView.background,
    states,
    madeIn,
    readFile,
    onNewTab,
    onShortcut,
    onZoom,
    app,
    start,
    stop,
    forget: () => session.forget(),
    wait: (ms) => void (time += ms),
    destroyWindow: () => void (destroyed = true),
    async opened(tab, url, title) {
      await pages.open(tab, url)
      const page = views.at(-1)?.webContents
      if (!page) throw new Error('No view was made')
      page.arrive(url, title)
      return page
    }
  }
}

const fileAt = (url: string): AnsweredFile => ({
  url,
  name: `${url.at(-1)}.pdf`,
  type: 'application/pdf',
  repeatable: true
})
const a = 'https://example.com/a'
const b = 'https://example.com/b'
const rect = { x: 600, y: 100, width: 300, height: 400 }

/** Promises that are already settled get their turn. */
const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

it('gives a page no Node, no preload and no dialogs', () => {
  const { session } = createFakeSession()
  expect(pagePreferences(session)).toEqual({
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
  })
})

describe('open', () => {
  it('loads the address once the way out is open, in one page for each tab', async () => {
    const { pages, views, contents, start } = setup()

    const opening = pages.open(1, a)
    expect(contents().asked).toEqual([])
    await opening
    expect(start).toHaveBeenCalledOnce()
    expect(contents().asked).toEqual([a])

    await pages.open(1, b)
    expect(contents().asked).toEqual([a, b])
    expect(views).toHaveLength(1)
  })

  it.each(['file:///C:/Windows/win.ini', 'javascript:alert(1)', 'https://ana@example.com/', 'example.com'])(
    'does nothing with %s',
    async (url) => {
      const { pages, views, start } = setup()
      await pages.open(1, url)
      expect(views).toHaveLength(0)
      expect(start).not.toHaveBeenCalled()
    }
  )

  it('says so when the way out cannot be opened, and tries again at a reload', async () => {
    const { pages, contents, states, start } = setup()
    start.mockRejectedValueOnce(new Error('no relay'))

    await pages.open(1, a)
    expect(contents().asked).toEqual([])
    expect(states.at(-1)).toMatchObject({ tab: 1, url: a, failure: 'unreachable', canGoBack: false })

    pages.reload(1)
    await settled()
    expect(contents().asked).toEqual([a])
    expect(states.at(-1)?.failure).toBeNull()
  })

  it('says so again when the same address is opened again and fails the same way', async () => {
    const { pages, states, start } = setup()
    start.mockRejectedValue(new Error('no core'))

    await pages.open(1, a)
    await pages.open(1, a)

    const failed = expect.objectContaining({ tab: 1, url: a, failure: 'unreachable' })
    expect(states).toEqual([failed, failed])
  })

  it('stops when the tab is closed while it connects', async () => {
    const { pages, contents, states } = setup()

    const opening = pages.open(1, a)
    pages.close(1)
    await opening
    expect(contents()).toMatchObject({ asked: [], closed: true })
    expect(states).toEqual([])
  })

  it('loads only the newest of two addresses opened while it connects', async () => {
    const { pages, contents } = setup()

    await Promise.all([pages.open(1, a), pages.open(1, b)])
    expect(contents().asked).toEqual([b])
  })

  it('says nothing of an older address that could not be opened', async () => {
    const { pages, contents, states, start } = setup()
    start.mockRejectedValueOnce(new Error('no relay'))

    const older = pages.open(1, a)
    pages.stop(1)
    await older
    expect(states).toEqual([])

    await pages.open(1, b)
    expect(contents().asked).toEqual([b])
  })

  it('asks for a new relay after core went away', async () => {
    const { pages, opened, forget, start } = setup()
    const page = await opened(1, a)

    forget()
    pages.reload(1)
    await settled()
    expect(start).toHaveBeenCalledTimes(2)
    expect(page.asked).toEqual([a, 'reload'])
  })

  it('leaves an address with another passage to the open page', async () => {
    const { pages, views, opened } = setup()
    const page = await opened(1, a)

    await pages.open(1, `${a}#:~:text=one`)
    await pages.open(1, `${a}#:~:text=one`)
    expect(page.asked).toEqual([a, `${a}#:~:text=one`, `${a}#:~:text=one`])
    expect(views).toHaveLength(1)
  })
})

describe('guards', () => {
  it.each([
    ['https://example.com/', true, false],
    ['http://example.com/', false, false],
    ['file:///C:/Windows/win.ini', true, true],
    ['file:///C:/Windows/win.ini', false, true],
    ['javascript:alert(1)', false, true],
    ['ms-settings:display', true, true],
    ['ms-settings:display', false, true],
    ['https://ana:pw@example.com/', true, true],
    ['about:blank', true, true],
    ['data:text/html,x', true, true],
    ['blob:https://example.com/1', true, true],
    ['about:srcdoc', false, false],
    ['data:text/html,x', false, false],
    ['blob:https://example.com/1', false, false]
  ])('a move to %s (main frame: %j) is prevented: %j', async (url, isMainFrame, prevented) => {
    const { opened } = setup()
    const page = await opened(1, a)

    for (const name of ['will-frame-navigate', 'will-redirect', ...(isMainFrame ? ['will-navigate'] : [])]) {
      const event = guardEvent(url, isMainFrame)
      page.emit(name, event)
      expect(event.prevented).toBe(prevented)
    }
  })

  it('opens a new tab for a window only after a press, and never the window', async () => {
    const { opened, onNewTab, wait } = setup()
    const page = await opened(1, a)

    expect(page.windowOpen({ url: b })).toEqual({ action: 'deny' })
    expect(onNewTab).not.toHaveBeenCalled()

    page.emit('input-event', {}, { type: 'mouseDown' })
    // An address that isn't let in doesn't use the turn up.
    expect(page.windowOpen({ url: 'file:///C:/' })).toEqual({ action: 'deny' })
    expect(onNewTab).not.toHaveBeenCalled()
    expect(page.windowOpen({ url: b })).toEqual({ action: 'deny' })
    page.windowOpen({ url: b })
    expect(onNewTab).toHaveBeenCalledExactlyOnceWith({ tab: 1, url: b })

    page.emit('input-event', {}, { type: 'rawKeyDown' })
    wait(1001)
    page.windowOpen({ url: b })
    expect(onNewTab).toHaveBeenCalledOnce()
  })

  it('offers no certificate, embeds nothing, and leaves without asking', async () => {
    const { opened } = setup()
    const page = await opened(1, a)

    const certificate = guardEvent()
    const callback = vi.fn()
    page.emit('select-client-certificate', certificate, a, [{}], callback)
    expect(certificate.prevented).toBe(true)
    expect(callback.mock.calls).toEqual([[]])

    for (const name of ['will-attach-webview', 'will-prevent-unload']) {
      const event = guardEvent()
      page.emit(name, event)
      expect(event.prevented).toBe(true)
    }
    expect(page.webRtc).toBe('disable_non_proxied_udp')
  })
})

describe('state', () => {
  it('keeps the old address and title until the new page is there', async () => {
    const { pages, opened, states } = setup()
    const page = await opened(1, a, 'Page A')
    const pageA: PageState = {
      tab: 1,
      url: a,
      title: 'Page A',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      failure: null
    }
    expect(states.at(-1)).toEqual(pageA)

    await pages.open(1, b)
    expect(states.at(-1)).toEqual({ ...pageA, loading: true })

    page.arrive(b, 'Page B')
    expect(states.at(-1)).toEqual({ ...pageA, url: b, title: 'Page B', canGoBack: true })
  })

  it('is told only when it differs from the last', async () => {
    const { opened, states } = setup()
    const page = await opened(1, a)
    const told = states.length

    page.emit('did-stop-loading')
    page.emit('page-title-updated')
    page.emit('did-navigate-in-page', {}, a, true)
    expect(states).toHaveLength(told)
  })

  it('follows a move inside the page, and not one in a frame', async () => {
    const { opened, states } = setup()
    const page = await opened(1, a)
    page.entries = [{ url: `${a}#part`, title: 'A page' }]

    page.emit('did-navigate-in-page', {}, 'https://ads.example/', false)
    expect(states.at(-1)?.url).toBe(a)
    page.emit('did-navigate-in-page', {}, `${a}#part`, true)
    expect(states.at(-1)?.url).toBe(`${a}#part`)
  })

  it('shows the address without its text fragment, and gives the whole one to the browser', async () => {
    const { pages, opened, states } = setup()
    await opened(1, `${a}#:~:text=one`)

    expect(states.at(-1)?.url).toBe(a)
    expect(pages.addressOf(1)).toBe(`${a}#:~:text=one`)
    expect(pages.addressOf(2)).toBeNull()
  })

  it('cuts the title to one line of 200 characters', async () => {
    const { opened, states } = setup()
    const page = await opened(1, a)

    page.retitle('  One\n\ttwo\u2028three  ')
    expect(states.at(-1)?.title).toBe('One two three')
    page.retitle('x'.repeat(300))
    expect(states.at(-1)?.title).toBe('x'.repeat(200))
  })
})

describe('failures', () => {
  it.each([
    [-105, a, 'unreachable'],
    [-199, a, 'unreachable'],
    [-200, a, 'certificate'],
    [-299, a, 'certificate'],
    [-300, a, 'unreachable'],
    [-130, 'http://192.168.1.1/', 'local'],
    [-20, a, 'unreachable']
  ])('error %i at %s is %s', async (code, url, failure) => {
    const { pages, contents, states } = setup()
    await pages.open(1, url)

    contents().fail(code, url)
    expect(states.at(-1)).toMatchObject({ url, title: '', loading: false, failure })
    expect(pages.addressOf(1)).toBe(url)
  })

  it('ignores a load that was replaced, and a frame that failed', async () => {
    const { opened, states } = setup()
    const page = await opened(1, a)

    page.emit('did-fail-load', {}, -3, 'ERR_ABORTED', b, true)
    page.emit('did-fail-load', {}, -105, 'ERR', 'https://ads.example/', false)
    expect(states.at(-1)).toMatchObject({ url: a, failure: null })
  })

  it('loads the failed address again at a reload, which ends the failure', async () => {
    const { pages, opened, states } = setup()
    const page = await opened(1, a)
    await pages.open(1, b)
    page.fail(-105, b)

    pages.reload(1)
    await settled()
    expect(page.asked).toEqual([a, b, b])
    expect(states.at(-1)).toMatchObject({ loading: true, failure: null })
  })

  it('goes back from a failed address to the page before', async () => {
    const { pages, opened } = setup()
    const page = await opened(1, a)
    await pages.open(1, b)
    page.fail(-105, b)

    pages.back(1)
    await settled()
    expect(page.asked).toEqual([a, b, 'back'])
  })

  it('reloads a page that crashed', async () => {
    const { pages, opened, states } = setup()
    const page = await opened(1, a, 'Page A')

    page.emit('render-process-gone', {}, { reason: 'clean-exit' })
    expect(states.at(-1)?.failure).toBeNull()
    page.emit('render-process-gone', {}, { reason: 'oom' })
    expect(states.at(-1)).toMatchObject({ url: a, title: 'Page A', failure: 'crashed' })

    pages.reload(1)
    await settled()
    expect(page.asked).toEqual([a, 'reload'])
    expect(states.at(-1)?.failure).toBeNull()
  })

  it('takes a page that closes itself for a crashed one', async () => {
    const { pages, contents, opened, states, layers } = setup()
    const page = await opened(1, a)
    pages.place(1, rect)

    page.emit('destroyed')
    expect(states.at(-1)).toMatchObject({ url: a, failure: 'crashed', canGoBack: false })
    expect(layers()).toEqual(['app'])
    pages.audible([1])
    pages.stop(1)
    pages.back(1)

    pages.reload(1)
    await settled()
    expect(contents(1).asked).toEqual([a])
  })
})

describe('a file', () => {
  it('leaves the page from before in place when it was a download, so back only ends the failure', async () => {
    const { pages, opened, states } = setup()
    const page = await opened(1, a, 'Page A')
    await pages.open(1, b)
    page.loading = false

    pages.fileAnswered(page.id, fileAt(b))
    expect(states.at(-1)).toMatchObject({ url: b, title: 'b.pdf', failure: 'file', canGoBack: true })

    pages.back(1)
    expect(page.asked).toEqual([a, b])
    expect(states.at(-1)).toMatchObject({ url: a, title: 'Page A', failure: null, canGoBack: false })
  })

  it("stays one after the cancelled load's own error, and back then loads the page before", async () => {
    const { pages, opened, states } = setup()
    const page = await opened(1, a)
    await pages.open(1, b)

    pages.fileAnswered(page.id, fileAt(b))
    page.fail(-20, b)
    expect(states.at(-1)).toMatchObject({ url: b, failure: 'file', canGoBack: true })

    pages.back(1)
    await settled()
    expect(page.asked).toEqual([a, b, 'back'])
  })

  it('has nothing to go back to when it was the first address', async () => {
    const { pages, contents, states } = setup()
    await pages.open(1, a)

    pages.fileAnswered(contents().id, fileAt(a))
    pages.back(1)
    expect(states.at(-1)).toMatchObject({ url: a, failure: 'file', canGoBack: false })

    pages.reload(1)
    await settled()
    expect(contents().asked).toEqual([a, a])
  })

  it('is loaded once, with the way out open, and again only after the page did', async () => {
    const { pages, contents, readFile, start } = setup()
    await expect(pages.readFile(1)).rejects.toThrow('There is no file')
    await pages.open(1, a)
    await expect(pages.readFile(1)).rejects.toThrow('There is no file')

    pages.fileAnswered(contents().id, fileAt(a))
    contents().fail(-20, a)
    const [first, second] = await Promise.all([pages.readFile(1), pages.readFile(1)])
    expect(first).toBe(second)
    expect(start).toHaveBeenCalledOnce()
    expect(readFile).toHaveBeenCalledExactlyOnceWith(fileAt(a), expect.any(AbortSignal))

    await pages.open(1, b)
    await expect(pages.readFile(1)).rejects.toThrow('There is no file')
  })

  it('that failed to load is tried again when it is asked for again', async () => {
    const { pages, contents, readFile } = setup()
    await pages.open(1, a)
    pages.fileAnswered(contents().id, fileAt(a))
    readFile.mockRejectedValueOnce(new Error('gone'))

    await expect(pages.readFile(1)).rejects.toThrow('gone')
    expect((await pages.readFile(1)).byteLength).toBe(3)
  })

  it('stops loading when its tab closes', async () => {
    const { pages, contents, readFile } = setup()
    await pages.open(1, a)
    pages.fileAnswered(contents().id, fileAt(a))
    await pages.readFile(1)

    pages.close(1)
    expect(readFile.mock.calls[0]?.[1].aborted).toBe(true)
  })

  it('is held for the last three tabs that showed one, and not after the data was cleared', async () => {
    const { pages, contents, readFile } = setup()
    for (const tab of [1, 2, 3, 4]) {
      await pages.open(tab, a)
      pages.fileAnswered(contents(tab - 1).id, fileAt(a))
      await pages.readFile(tab)
    }
    await pages.readFile(4)
    expect(readFile).toHaveBeenCalledTimes(4)
    await pages.readFile(1)
    expect(readFile).toHaveBeenCalledTimes(5)

    await pages.clearData()
    await pages.readFile(1)
    expect(readFile).toHaveBeenCalledTimes(6)
  })

  it('of a page that is gone says nothing', async () => {
    const { pages, opened, states } = setup()
    const page = await opened(1, a)
    pages.close(1)
    const told = states.length

    pages.fileAnswered(page.id, fileAt(b))
    page.emit('did-stop-loading')
    expect(states).toHaveLength(told)
  })
})

it('makes the passage look like the text around it, on every page', async () => {
  const { opened, pages } = setup()
  const page = await opened(1, a)
  await pages.open(1, b)
  page.arrive(b)
  const style = '::target-text { background-color: transparent; color: inherit }'
  expect(page.css).toEqual([style, style])
})

describe('place', () => {
  it.each([
    { name: 'rounds', given: { x: 600.4, y: 100.6, width: 300, height: 400 }, bounds: [600, 101, 300, 400] },
    {
      name: 'stays below 78px',
      given: { x: 600, y: 0, width: 300, height: 400 },
      bounds: [600, 78, 300, 322]
    },
    {
      name: 'stays in at the left',
      given: { x: -50, y: 100, width: 300, height: 400 },
      bounds: [0, 100, 250, 400]
    },
    {
      name: 'stays in at the right and the bottom',
      given: { x: 900, y: 600, width: 300, height: 400 },
      bounds: [900, 600, 100, 100]
    }
  ])('$name', async ({ given, bounds: [x, y, width, height] }) => {
    const { pages, views, opened } = setup()
    await opened(1, a)
    pages.place(1, given)
    expect(views[0]?.bounds).toEqual({ x, y, width, height })
  })

  it.each([
    { name: 'no width', given: { ...rect, width: 0.4 } },
    { name: 'no height', given: { ...rect, height: 0 } },
    { name: 'a place above the bars', given: { ...rect, y: 0, height: 78 } },
    { name: 'a place outside the window', given: { ...rect, x: 1000 } },
    { name: 'numbers that are none', given: { ...rect, width: NaN } }
  ])('hides the page with $name', async ({ given }) => {
    const { pages, opened, layers } = setup()
    await opened(1, a)
    pages.place(1, rect)
    pages.place(1, given)
    expect(layers()).toEqual(['app'])
  })

  it.each([
    { name: 'is as much larger', zoom: 1.5, given: [100, 78, 300, 200], bounds: [150, 117, 450, 300] },
    {
      name: 'stays below the larger bars',
      zoom: 1.5,
      given: [100, 0, 300, 200],
      bounds: [150, 117, 450, 183]
    },
    { name: 'is cut to the window', zoom: 2, given: [300, 200, 300, 300], bounds: [600, 400, 400, 300] }
  ])('of a zoomed app $name', async ({ zoom, given, bounds }) => {
    const { pages, views, opened, app } = setup()
    app.zoomFactor = zoom
    await opened(1, a)

    const [x = 0, y = 0, width = 0, height = 0] = given
    pages.place(1, { x, y, width, height })

    const [left, top, across, down] = bounds
    expect(views[0]?.bounds).toEqual({ x: left, y: top, width: across, height: down })
  })

  it('shows one page at a time, and none for a tab without one', async () => {
    const { pages, opened, layers } = setup()
    await opened(1, a)
    await opened(2, b)

    pages.place(1, rect)
    pages.place(2, rect)
    expect(layers()).toEqual(['app', 1])
    pages.place(3, rect)
    expect(layers()).toEqual(['app'])
  })

  it('does nothing when it is the same again', async () => {
    const { pages, views, opened } = setup()
    await opened(1, a)
    pages.place(1, rect)
    const setBounds = vi.spyOn(views[0] as FakeView, 'setBounds')

    pages.place(1, { ...rect })
    expect(setBounds).not.toHaveBeenCalled()
    pages.place(1, { ...rect, width: 200 })
    expect(setBounds).toHaveBeenCalledOnce()
  })
})

describe('layers', () => {
  it('lays the page over the app, under it while covered, and takes it away', async () => {
    const { pages, opened, layers, background } = setup()
    await opened(1, a)
    expect([layers(), background()]).toEqual([['app'], white])

    pages.place(1, rect)
    expect([layers(), background()]).toEqual([['app', 0], clear])
    pages.cover(true)
    expect([layers(), background()]).toEqual([[0, 'app'], clear])
    pages.cover(false)
    expect([layers(), background()]).toEqual([['app', 0], clear])
    pages.hide()
    expect([layers(), background()]).toEqual([['app'], white])
  })

  it('covers a page that is placed later too', async () => {
    const { pages, opened, layers } = setup()
    await opened(1, a)
    await opened(2, b)
    pages.cover(true)

    pages.place(1, rect)
    expect(layers()).toEqual([0, 'app'])
    pages.place(2, rect)
    expect(layers()).toEqual([1, 'app'])
  })

  it("keeps the app's layer clear when the theme changes", async () => {
    const { pages, opened, background } = setup()
    await opened(1, a)
    pages.place(1, rect)

    nativeTheme.emit('updated')
    expect(background()).toBe(clear)
    pages.hide()
    nativeTheme.emit('updated')
    expect(background()).toBe(white)
  })
})

describe('at most 10 pages', () => {
  const address = (tab: number): string => `https://example.com/${tab}`

  /** Ten tabs, 1 to 10; the first has a page to go back to and one to go forward to. */
  async function full(): Promise<Setup> {
    const all = setup()
    const first = await all.opened(1, address(1), 'One')
    first.entries = [
      { url: `${address(1)}/before`, title: 'Before' },
      { url: address(1), title: 'One' },
      { url: `${address(1)}/after`, title: 'After' }
    ]
    first.index = 1
    for (let tab = 2; tab <= maxPages; tab++) await all.opened(tab, address(tab))
    return all
  }

  it('puts the one away that was used longest ago', async () => {
    const { pages, contents, opened, views } = await full()
    await pages.open(1, address(1))

    await opened(11, address(11))
    expect(views.filter((view) => !view.webContents.closed)).toHaveLength(maxPages)
    expect(contents(1).closed).toBe(true)
  })

  it('never puts the placed one away', async () => {
    const { pages, contents, opened } = await full()
    pages.place(1, rect)
    for (let tab = 2; tab <= maxPages; tab++) await pages.open(tab, address(tab))

    await opened(11, address(11))
    expect(contents(0).closed).toBe(false)
    expect(contents(1).closed).toBe(true)
  })

  it.each<{ name: string; act: (pages: Pages) => unknown; asked: string[] }>([
    { name: 'place', act: (pages) => pages.place(1, rect), asked: ['restore 1'] },
    { name: 'reload', act: (pages) => pages.reload(1), asked: ['restore 1'] },
    { name: 'back', act: (pages) => pages.back(1), asked: ['restore 0'] },
    { name: 'forward', act: (pages) => pages.forward(1), asked: ['restore 2'] },
    { name: 'open', act: (pages) => pages.open(1, b), asked: ['restore 1', b] }
  ])('brings it back with its history by $name', async ({ act, asked }) => {
    const { pages, contents, opened, states } = await full()
    await opened(11, address(11))
    expect(contents(0).closed).toBe(true)
    expect(pages.addressOf(1)).toBe(address(1))

    act(pages)
    await settled()
    const back = contents(11)
    expect(back.asked).toEqual(asked)
    expect(back.entries.map(({ title }) => title)).toEqual(['Before', 'One', 'After'])
    expect(back.focused).toBe(0)
    expect(states.at(-1)).toMatchObject({ tab: 1, loading: true })
  })

  it('brings a page back that had not arrived yet', async () => {
    const { pages, contents, states, opened } = setup()
    await pages.open(1, a)
    for (let tab = 2; tab <= maxPages + 1; tab++) await opened(tab, address(tab))
    expect(contents(0).closed).toBe(true)
    expect(states.filter(({ tab }) => tab === 1).at(-1)?.loading).toBe(false)

    pages.place(1, rect)
    await settled()
    expect(contents(11).asked).toEqual([a])
  })

  it('gives the page that comes back its sound, zoom and viewport', async () => {
    const { pages, contents, opened } = await full()
    pages.audible([1])
    pages.setMuted(1, true)
    pages.setZoom(1, 1.5)
    pages.setViewport(1, 'phone')
    await opened(11, address(11))
    expect(contents(0).closed).toBe(true)

    // No page runs in the new view yet.
    pages.place(1, rect)
    const back = contents(11)
    expect(back.emulated).toEqual([])
    expect(back.zooms).toEqual(['isolated', 1.5])
    expect(back.muted).toBe(true)

    await settled()
    back.arrive(address(1))
    expect(back.emulated).toEqual([{ width: 375, height: 812, scale: 0.8 }])
    expect(back.zooms.at(-1)).toBe(1.5)
  })
})

it('mutes every page that was not named', async () => {
  const { pages, contents, opened } = setup()
  await opened(1, a)
  expect(contents(0).muted).toBe(true)

  pages.audible([1, 2])
  expect(contents(0).muted).toBe(false)
  await opened(2, b)
  expect(contents(1).muted).toBe(false)

  pages.audible([2])
  expect([contents(0).muted, contents(1).muted]).toEqual([true, false])
})

it('keeps a muted page silent, and lets an unmuted one be heard only when it is named', async () => {
  const { pages, opened } = setup()
  const page = await opened(1, a)

  pages.setMuted(1, true)
  pages.audible([1])
  expect(page.muted).toBe(true)
  pages.setMuted(1, false)
  expect(page.muted).toBe(false)
  pages.audible([])
  pages.setMuted(1, false)
  expect(page.muted).toBe(true)
})

it('does nothing with the sound, zoom and viewport of a tab without a page', () => {
  const { pages, views, states } = setup()
  pages.setMuted(1, true)
  pages.setZoom(1, 2)
  pages.setViewport(1, 'phone')
  expect([views, states]).toEqual([[], []])
})

it('zooms each page by itself', async () => {
  const { pages, opened } = setup()
  const first = await opened(1, a)
  const second = await opened(2, a)
  expect(first.zooms.slice(0, 2)).toEqual(['isolated', 1])

  pages.setZoom(1, 0.5)
  pages.setZoom(2, 2)
  expect([first.zooms.at(-1), second.zooms.at(-1)]).toEqual([0.5, 2])

  first.zooms = []
  first.arrive(b)
  expect(first.zooms).toEqual([0.5, 0.5])
})

describe("the app's zoom", () => {
  it('zooms a page that fills its place along with the app, and a device by its tab alone', async () => {
    const { pages, opened, app } = setup()
    const page = await opened(1, a)
    pages.setZoom(1, 1.25)

    app.zoomFactor = 1.5
    pages.appZoomed()
    expect(page.zooms.at(-1)).toBe(1.875)
    pages.setViewport(1, 'phone')
    expect(page.zooms.at(-1)).toBe(1.25)
    pages.setViewport(1, 'responsive')
    expect(page.zooms.at(-1)).toBe(1.875)
  })

  it('reaches a page that is not placed', async () => {
    const { pages, opened, app } = setup()
    const first = await opened(1, a)
    const second = await opened(2, b)
    pages.place(2, rect)

    app.zoomFactor = 1.5
    pages.appZoomed()

    expect([first.zooms.at(-1), second.zooms.at(-1)]).toEqual([1.5, 1.5])
  })
})

describe('viewport', () => {
  const place = { x: 600, y: 90, width: 300, height: 600 }

  it('has the size of the device, scaled to its place, at every load and at another place', async () => {
    const { pages, opened } = setup({ height: 800 })
    const page = await opened(1, a)
    pages.place(1, { ...place, height: 650 })
    pages.setViewport(1, 'phone')
    // The larger of 300 / 375 and 650 / 812.
    const phone = { width: 375, height: 812, scale: 650 / 812 }
    expect(page.emulated).toEqual([phone])

    page.arrive(b)
    expect(page.emulated).toEqual([phone, phone])
    pages.place(1, { ...place, width: 150, height: 325 })
    expect(page.emulated).toEqual([phone, phone, { ...phone, scale: 325 / 812 }])
  })

  it('waits for the place of a page that has none', async () => {
    const { pages, opened } = setup()
    const page = await opened(1, a)
    pages.setViewport(1, 'desktop')
    page.arrive(b)
    expect(page.emulated).toEqual([])

    pages.place(1, place)
    expect(page.emulated).toEqual([{ width: 1280, height: 800, scale: 0.75 }])
  })

  it('stays off once it is the size of its place again', async () => {
    const { pages, opened } = setup()
    const page = await opened(1, a)
    pages.place(1, place)
    pages.setViewport(1, 'tablet')
    pages.setViewport(1, 'responsive')
    page.arrive(b)
    expect(page.emulated).toEqual([{ width: 768, height: 1024, scale: 600 / 1024 }, 'off'])
  })

  // Electron ends the whole app when it is asked for a view without a running page.
  it('leaves a page alone that has not arrived or has crashed, until it is there', async () => {
    const { pages, contents } = setup()
    await pages.open(1, a)
    pages.place(1, place)
    pages.setViewport(1, 'desktop')
    pages.setViewport(1, 'responsive')
    pages.setViewport(1, 'desktop')
    const page = contents()
    expect(page.emulated).toEqual([])
    page.arrive(a)
    expect(page.emulated).toHaveLength(1)

    page.running = false
    page.emit('render-process-gone', {}, { reason: 'crashed' })
    pages.place(1, { ...place, width: 200 })
    pages.setViewport(1, 'responsive')
    pages.setViewport(1, 'desktop')
    expect(page.emulated).toHaveLength(1)
    page.arrive(a)
    expect(page.emulated).toHaveLength(2)
  })
})

describe('capture', () => {
  it('gives the picture of the placed page, also while it is covered', async () => {
    const { pages, opened } = setup()
    await opened(1, a)
    pages.place(1, rect)
    expect(await pages.capture(1)).toEqual(Buffer.from('png'))
    pages.cover(true)
    expect(await pages.capture(1)).toEqual(Buffer.from('png'))
  })

  it('refuses every other tab without asking Electron', async () => {
    const { pages, opened } = setup()
    const page = await opened(1, a)
    await opened(2, b)
    await expect(pages.capture(1)).rejects.toThrow('not on screen')
    pages.place(2, rect)
    await expect(pages.capture(1)).rejects.toThrow('not on screen')
    await expect(pages.capture(3)).rejects.toThrow('not on screen')
    expect(page.capturePage).not.toHaveBeenCalled()
  })

  it('refuses an empty picture', async () => {
    const { pages, opened } = setup()
    const page = await opened(1, a)
    pages.place(1, rect)
    page.capturePage.mockResolvedValue({ isEmpty: () => true, toPNG: () => Buffer.alloc(0) })
    await expect(pages.capture(1)).rejects.toThrow('empty')
  })

  it('gives up after 5 s', async () => {
    const { pages, opened } = setup()
    const page = await opened(1, a)
    pages.place(1, rect)
    page.capturePage.mockReturnValue(new Promise(() => undefined))
    vi.useFakeTimers()
    try {
      const failed = vi.fn()
      pages.capture(1).catch(failed)
      await vi.advanceTimersByTimeAsync(4999)
      expect(failed).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(failed).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('closing', () => {
  it('takes the page away and shuts the way out after the last one', async () => {
    const { pages, contents, opened, layers, background, stop } = setup()
    await opened(1, a)
    await opened(2, b)
    pages.place(1, rect)

    pages.close(1)
    expect(contents(0).closed).toBe(true)
    expect([layers(), background()]).toEqual([['app'], white])
    await settled()
    expect(stop).not.toHaveBeenCalled()

    pages.close(2)
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce())
  })

  it('keeps the way out open for a page that is put away', async () => {
    const { pages, contents, opened, stop } = setup()
    for (let tab = 1; tab <= maxPages + 1; tab++) await opened(tab, a)
    for (let tab = 2; tab <= maxPages + 1; tab++) pages.close(tab)
    expect(contents(0).closed).toBe(true)
    await settled()
    expect(stop).not.toHaveBeenCalled()

    pages.close(1)
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce())
  })

  it('closes all of them, also when the window is gone', async () => {
    const { pages, contents, opened, destroyWindow, stop } = setup()
    await opened(1, a)
    await opened(2, b)
    pages.place(1, rect)
    destroyWindow()

    pages.closeAll()
    expect([contents(0).closed, contents(1).closed]).toEqual([true, true])
    expect(pages.addressOf(1)).toBeNull()
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce())
  })

  it.each([
    { name: 'with a page open', withPage: true },
    { name: 'with no page open', withPage: false }
  ])('forgets what was covered and heard, $name', async ({ withPage }) => {
    const { pages, opened, views, layers } = setup()
    if (withPage) await opened(1, a)
    pages.cover(true)
    pages.audible([1])
    pages.closeAll()

    const page = await opened(1, a)
    pages.place(1, rect)
    expect(layers()).toEqual(['app', views.length - 1])
    expect(page.muted).toBe(true)
  })
})

it('stops a load', async () => {
  const { pages, opened } = setup()
  const page = await opened(1, a)
  await pages.open(1, b)
  pages.stop(1)
  expect(page.stopped).toBe(1)
})

describe('keys', () => {
  const bare = { type: 'keyDown', control: false, shift: false, alt: false, meta: false }

  it('go back in the page they are pressed in, and only there', async () => {
    const { opened, onShortcut, app } = setup()
    const first = await opened(1, a)
    first.arrive(b)
    const second = await opened(2, a)
    second.arrive(b)

    const event = guardEvent()
    first.emit('before-input-event', event, { ...bare, key: 'ArrowLeft', alt: true })
    await settled()
    expect(event.prevented).toBe(true)
    expect(first.asked).toEqual([a, 'back'])
    expect(second.asked).toEqual([a])
    expect(onShortcut).not.toHaveBeenCalled()
    expect(app.focused).toBe(0)
  })

  it.each([
    { quiet: false, focused: 1 },
    { quiet: true, focused: 0 }
  ])('pass a shortcut of the app on once, quiet $quiet', async ({ quiet, focused }) => {
    const { opened, onShortcut, app } = setup({ quiet })
    const page = await opened(1, a)
    onShortcut.mockImplementation(() => expect(app.focused).toBe(focused))

    const event = guardEvent()
    page.emit('before-input-event', event, { ...bare, key: 'k', control: true })
    page.emit('before-input-event', guardEvent(), { ...bare, type: 'keyUp', key: 'k', control: true })
    expect(event.prevented).toBe(true)
    expect(onShortcut).toHaveBeenCalledExactlyOnceWith({ key: 'k', ctrl: true, shift: false, alt: false })
    expect(app.focused).toBe(focused)
    expect(page.asked).toEqual([a])
  })

  it('zoom the app, which no page can take, and leave the page its focus', async () => {
    const { opened, onZoom, onShortcut, app } = setup()
    const page = await opened(1, a)

    const event = guardEvent()
    page.emit('before-input-event', event, { ...bare, key: '=', code: 'Equal', control: true })

    expect(event.prevented).toBe(true)
    expect(onZoom).toHaveBeenCalledExactlyOnceWith('in')
    expect(onShortcut).not.toHaveBeenCalled()
    expect([app.focused, page.focused]).toEqual([0, 0])
    expect(page.asked).toEqual([a])
  })

  it('of the page stay with it', async () => {
    const { opened, onShortcut } = setup()
    const page = await opened(1, a)

    const event = guardEvent()
    page.emit('before-input-event', event, { ...bare, key: 'c', control: true })
    expect(event.prevented).toBe(false)
    expect(onShortcut).not.toHaveBeenCalled()
  })
})

describe('focus', () => {
  it('goes to the page at its first place after open, and at once when it is placed', async () => {
    const { pages, opened } = setup()
    const page = await opened(1, a)
    expect(page.focused).toBe(0)

    pages.place(1, rect)
    expect(page.focused).toBe(1)
    pages.hide()
    pages.place(1, rect)
    expect(page.focused).toBe(1)

    await pages.open(1, b)
    expect(page.focused).toBe(2)
  })

  it('never goes to a page in a quiet run', async () => {
    const { pages, opened } = setup({ quiet: true })
    const page = await opened(1, a)
    pages.place(1, rect)
    await pages.open(1, b)
    expect(page.focused).toBe(0)
  })
})

describe('the data of the pages', () => {
  const c = 'https://example.com/c'
  const lastState = ({ states }: Setup, tab: number): PageState | undefined =>
    states.filter((state) => state.tab === tab).at(-1)

  /** Tab 1 is placed and has a page before and one after, tab 2 has one before, tab 3 never arrived. */
  async function three(): Promise<Setup> {
    const all = setup()
    const first = await all.opened(1, a, 'A')
    first.entries = [
      { url: b, title: 'B', pageState: 'typed' },
      { url: a, title: 'A', pageState: 'typed' },
      { url: c, title: 'C', pageState: 'typed' }
    ]
    first.index = 1
    const second = await all.opened(2, a, 'A')
    second.arrive(b, 'B')
    await all.pages.open(3, c)
    all.pages.place(1, rect)
    return all
  }

  /** `three()`, in the middle of a clearData() that ends with `release`. */
  async function paused(): Promise<Setup & { release: () => Promise<void> }> {
    const all = await three()
    const { quit } = all.sessions
    let letGo = (): void => undefined
    quit.held = new Promise((resolve) => (letGo = resolve))
    const done = all.pages.clearData()
    await vi.waitFor(() => expect(quit.calls).toContain('clearData'))
    return {
      ...all,
      async release() {
        letGo()
        await done
        await settled()
      }
    }
  }

  it('is deleted only when every view is gone; then the placed page loads again, without its history', async () => {
    const all = await three()
    const { pages, sessions, views, contents, layers } = all
    let gone: boolean[] = []
    sessions.quit.onCall = (call) => {
      if (call === 'clearData') gone = views.map((view) => view.webContents.gone)
    }

    await pages.clearData()
    await settled()
    expect(gone).toEqual([true, true, true])
    expect(views).toHaveLength(4)
    expect(views[3]?.bounds).toEqual(rect)
    expect(layers()).toEqual(['app', 3])
    expect(contents(3).asked).toEqual(['restore 0'])
    expect(contents(3).entries).toEqual([{ url: a, title: 'A' }])
    expect(lastState(all, 1)).toMatchObject({ url: a, canGoBack: false, canGoForward: false })
    expect(lastState(all, 2)).toMatchObject({ url: b, title: 'B', canGoBack: false })

    pages.place(2, rect)
    await settled()
    expect(contents(4).entries).toEqual([{ url: b, title: 'B' }])
    pages.place(3, rect)
    await settled()
    expect(contents(5).asked).toEqual([c])
  })

  it('leaves a page that failed only its address, and forgets the history of one put away before', async () => {
    const all = setup()
    const { pages, contents, opened } = all
    const failed = await opened(1, a)
    await pages.open(1, b)
    failed.fail(-105, b)
    const early = await opened(2, a)
    early.arrive(b, 'B')
    for (let tab = 3; tab <= maxPages + 2; tab++) await opened(tab, c)
    expect([failed.closed, early.closed]).toEqual([true, true])

    await pages.clearData()
    expect(lastState(all, 1)).toMatchObject({ url: b, failure: 'unreachable', canGoBack: false })
    expect(lastState(all, 2)).toMatchObject({ url: b, title: 'B', canGoBack: false })
    pages.place(1, rect)
    await settled()
    expect(contents(maxPages + 2).asked).toEqual([b])
    pages.place(2, rect)
    await settled()
    expect(contents(maxPages + 3).entries).toEqual([{ url: b, title: 'B' }])
  })

  it('goes to the other session with the pages and their history', async () => {
    const all = await three()
    const { pages, contents, madeIn, sessions } = all
    const { entries } = contents(0)

    await pages.keepCookies('clear')
    await settled()
    expect(madeIn).toEqual([...Array(3).fill(sessions.quit.session), sessions.clear.session])
    expect(contents(3).asked).toEqual(['restore 1'])
    expect(contents(3).entries).toEqual(entries)
    expect(lastState(all, 1)).toMatchObject({ canGoBack: true, canGoForward: true })
    expect(lastState(all, 2)).toMatchObject({ canGoBack: true })
  })

  it('waits also for a page that was closed just before', async () => {
    const { pages, opened, sessions } = setup()
    const page = await opened(1, a)
    let gone = false
    sessions.quit.onCall = () => void (gone = page.gone)
    pages.close(1)
    await pages.clearData()
    expect(gone).toBe(true)
  })

  it.each<{ name: string; act: (pages: Pages) => unknown; shown: number | null; asked?: string[] }>([
    { name: 'open of a new tab', act: (pages) => pages.open(4, b), shown: 1, asked: ['restore 0'] },
    { name: 'open of the placed tab', act: (pages) => pages.open(1, b), shown: 1, asked: ['restore 0', b] },
    { name: 'place of another tab', act: (pages) => pages.place(2, rect), shown: 2, asked: ['restore 0'] },
    { name: 'hide', act: (pages) => pages.hide(), shown: null },
    { name: 'close of the placed tab', act: (pages) => pages.close(1), shown: null },
    { name: 'close of another tab', act: (pages) => pages.close(2), shown: 1, asked: ['restore 0'] },
    { name: 'closeAll', act: (pages) => pages.closeAll(), shown: null },
    { name: 'reload', act: (pages) => pages.reload(1), shown: 1, asked: ['restore 0'] },
    { name: 'back', act: (pages) => pages.back(1), shown: 1, asked: ['restore 0'] },
    { name: 'forward', act: (pages) => pages.forward(1), shown: 1, asked: ['restore 0'] }
  ])('makes no view for $name until it is done', async ({ act, shown, asked }) => {
    const all = await paused()
    const { pages, views, contents, layers, release } = all
    act(pages)
    await settled()
    expect(views).toHaveLength(3)
    expect(layers()).toEqual(['app'])

    await release()
    if (shown === null) {
      expect(views).toHaveLength(3)
      expect(layers()).toEqual(['app'])
      return
    }
    expect(views).toHaveLength(4)
    expect(layers()).toEqual(['app', 3])
    expect(contents(3).asked).toEqual(asked)
    contents(3).arrive(c)
    expect(lastState(all, shown)?.url).toBe(c)
  })

  it('loads an address opened meanwhile when its tab is placed, with the focus', async () => {
    const { pages, contents, release } = await paused()
    await pages.open(4, b)
    pages.place(4, rect)
    await release()
    expect(contents(3).asked).toEqual([b])
    expect(contents(3).focused).toBe(1)
  })

  it('forgets an address opened meanwhile that is stopped, and gives no picture', async () => {
    const { pages, contents, release } = await paused()
    await pages.open(1, c)
    pages.stop(1)
    await expect(pages.capture(1)).rejects.toThrow('not on screen')
    await release()
    expect(contents(3).asked).toEqual(['restore 0'])
  })

  it('does not wait longer than 2 s for a view that never goes', async () => {
    const { pages, contents, sessions } = await three()
    contents(1).hangs = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const done = pages.clearData()
      await settled()
      await settled()
      await vi.advanceTimersByTimeAsync(1999)
      expect(sessions.quit.calls).not.toContain('clearData')
      await vi.advanceTimersByTimeAsync(1)
      await done
      expect(sessions.quit.calls).toContain('clearData')
    } finally {
      vi.useRealTimers()
    }
  })

  it('brings the page back also when it cannot be deleted', async () => {
    const { pages, contents, sessions, layers } = await three()
    sessions.quit.failing.add('clearData')
    await expect(pages.clearData()).rejects.toThrow(/^The browsing data could not be cleared$/)
    await settled()
    expect(contents(3).asked).toEqual(['restore 0'])
    expect(layers()).toEqual(['app', 3])
  })

  it('is moved and deleted one after the other', async () => {
    const { pages, sessions, views, layers, contents } = await three()
    await Promise.all([pages.keepCookies('clear'), pages.clearData()])
    await settled()
    // The memory session was emptied by the move, the disk one by the deletion.
    expect(sessions.quit.calls.filter((call) => call === 'clearData')).toHaveLength(1)
    expect(sessions.clear.calls.filter((call) => call === 'clearData')).toHaveLength(1)
    expect(views.filter((view) => !view.webContents.closed)).toHaveLength(1)
    expect(layers()).toEqual(['app', views.length - 1])
    expect(contents(views.length - 1).asked.at(-1)).toBe(a)
  })
})
