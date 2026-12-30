// The app window: opened where the user left it (kept on-screen), and its position saved as it moves. The app is a
// view in it rather than the window's own page: Electron can't put another view under a BrowserWindow's page.
import { is } from '@electron-toolkit/utils'
import { app, BaseWindow, screen, WebContentsView, type WebContents } from 'electron'
import { join } from 'path'
import icon from '../../resources/icon.png?asset'
import { ipcChannels, type ZoomAction } from '../shared/ipc'
import { windowMinSize } from '../shared/settings'
import { debounce } from './debounce'
import { log } from './logger'
import type { SettingsStore } from './settingsStore'
import { followThemeBackground, windowBackground } from './theme'
import { safeWindowBounds } from './windowBounds'
import { zoomKey } from './zoom'

/** How long the window must be still before its position is saved; a drag fires many move events. */
const saveBoundsDelayMs = 500

/** e2e runs only: nothing appears on the developer's screen and the window never takes their focus. */
export function isE2eRun(): boolean {
  return !app.isPackaged && process.env['OPENVATRA_E2E'] === '1'
}

/** The main window and the app in it. */
export interface AppWindow {
  window: BaseWindow
  /** The app's layer: as large as the window. */
  view: WebContentsView
  /** The app's page. */
  contents: WebContents
}

export function showWindow(window: BaseWindow): void {
  if (isE2eRun()) window.showInactive()
  else window.show()
}

/** `show: false` keeps the window hidden (started at login: only the tray icon appears). */
export function createMainWindow(appUrl: string, store: SettingsStore, show: boolean): AppWindow {
  // Displays are read now, not when the bounds were saved: monitors may have changed since.
  const bounds = safeWindowBounds(
    store.get().window,
    screen.getAllDisplays().map((display) => display.workArea),
    screen.getPrimaryDisplay().workArea
  )

  const window = new BaseWindow({
    ...bounds,
    minWidth: windowMinSize.width,
    minHeight: windowMinSize.height,
    title: 'OpenVatra',
    show: false,
    // Showing inactive isn't enough: maximize() activates the window too, unless it can't be focused at all.
    focusable: !isE2eRun(),
    // Transparent rather than hidden or off-screen: the page still renders and the window keeps its real bounds.
    opacity: isE2eRun() ? 0 : 1,
    autoHideMenuBar: true,
    // No Windows caption: the UI draws its own title bar and window buttons. Resize borders, the shadow and
    // Aero Snap (drag to a screen edge) stay.
    titleBarStyle: 'hidden',
    backgroundColor: windowBackground(),
    icon
  })
  const view = new WebContentsView({
    // Security baseline (AGENTS.md): the UI runs like an untrusted web page. It has no Node.js access, lives in
    // its own isolated JavaScript world, and the preload that bridges to it is sandboxed too.
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Here, so the first frame already has it.
      zoomFactor: store.get().zoomFactor
    }
  })
  const contents = view.webContents
  keepZoom(contents, store, window)
  // A view is white until its page paints.
  view.setBackgroundColor(windowBackground())
  window.contentView.addChildView(view)
  fillWindow(window, view)

  // An invisible window must not swallow the developer's clicks; Playwright's input doesn't go through Windows.
  if (isE2eRun()) window.setIgnoreMouseEvents(true)
  rememberBounds(window, store)
  followThemeBackground({ window, view })
  watchShortcuts(contents, store)
  // The UI's maximize button shows Maximize or Restore. Maximizing can also happen without it (double-click on
  // the title bar, dragging to the top edge), so main tells the UI whenever the state changes.
  const sendMaximized = (): void => contents.send(ipcChannels.windowMaximizedChanged, window.isMaximized())
  window.on('maximize', sendMaximized)
  window.on('unmaximize', sendMaximized)
  // The page can't write files, so its errors would only reach DevTools. Copy them into main.log, where a bug
  // report can find them. Errors only: warnings and info would bury the log.
  contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
    if (level === 'error') log.error(`Page: ${message} (${sourceId}:${lineNumber})`)
  })
  // Hidden or not, the page loads now, so opening it from the tray later is instant.
  // Once: a reload must not bring a hidden window back.
  if (show) {
    contents.once('did-finish-load', () => {
      showWindow(window)
      // Showing a BaseWindow focuses the window only; without this the first key press would go nowhere.
      if (!isE2eRun()) contents.focus()
    })
  }
  // Closing a BaseWindow leaves its views, and so the app's page, alive.
  window.on('closed', () => contents.close())

  void contents.loadURL(appUrl)
  return { window, view, contents }
}

/** Keeps the app's layer as large as the window, also when it is maximized or restored. */
function fillWindow(window: BaseWindow, view: WebContentsView): void {
  const fill = (): void => {
    const { width, height } = window.contentView.getBounds()
    view.setBounds({ x: 0, y: 0, width, height })
  }
  fill()
  window.contentView.on('bounds-changed', fill)
}

/** A zoom key's step, also one pressed in a web page: there is nobody to tell of a failed save but the log. */
export function zoomByKey(store: SettingsStore, action: ZoomAction): void {
  store.zoom(action).catch((error) => log.warn('The zoom could not be saved', error))
}

/** Shows the page at the zoom in the settings, which is the only one it has. */
function keepZoom(contents: WebContents, store: SettingsStore, window: BaseWindow): void {
  // By itself Chromium remembers a zoom of its own in its profile.
  contents.setZoomMode('isolated')
  // In that mode a load forgets the factor.
  contents.on('did-navigate', () => contents.setZoomFactor(store.get().zoomFactor))
  const stop = store.onChange(({ zoomFactor }, previous) => {
    if (zoomFactor !== previous.zoomFactor) contents.setZoomFactor(zoomFactor)
  })
  window.on('closed', stop)
}

/**
 * The zoom keys zoom the app. Development: F12 toggles DevTools. Production: the key that would reload the page does
 * nothing.
 */
function watchShortcuts(contents: WebContents, store: SettingsStore): void {
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const zoom = zoomKey(input)
    if (zoom) {
      event.preventDefault()
      zoomByKey(store, zoom)
      return
    }
    if (is.dev) {
      if (input.key !== 'F12') return
      if (contents.isDevToolsOpened()) contents.closeDevTools()
      else contents.openDevTools({ mode: 'undocked' })
      return
    }
    // With Alt it is AltGr, which types characters on many keyboards.
    if (!input.control || input.alt) return
    if (input.key.toLowerCase() === 'r') event.preventDefault()
  })
}

/**
 * Closing the window hides it to the tray while `shouldHide()` says so: false during a real quit (tray menu,
 * Windows shutdown) and when the user chose "Quit OpenVatra" for closing. Then the close goes through, and with
 * the last window gone Electron quits the app.
 */
export function hideOnClose(window: BaseWindow, shouldHide: () => boolean, onHidden: () => void): void {
  window.on('close', (event) => {
    if (!shouldHide()) return
    event.preventDefault()
    window.hide()
    onHidden()
  })
}

function rememberBounds(window: BaseWindow, store: SettingsStore): void {
  const saveBounds = debounce(() => {
    // Normal bounds: the size it returns to from maximized, so a maximized window doesn't save as the full screen.
    store
      .setWindowBounds(window.getNormalBounds())
      .catch((error) => log.warn('Window position could not be saved', error))
  }, saveBoundsDelayMs)

  window.on('move', saveBounds)
  window.on('resize', saveBounds)
  // Closing within the delay would lose the last move; save it now, while the window still exists.
  window.on('close', () => saveBounds.flush())
}
