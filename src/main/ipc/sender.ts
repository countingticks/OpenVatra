import type { BaseWindow, IpcMainInvokeEvent } from 'electron'
import { log } from '../logger'
import { isAppUrl } from '../urlPolicy'
import type { AppWindow } from '../window'

export interface SenderCheck {
  /** Throws 'Request refused' (and logs a warning) unless the sender is the main frame of the app's own page. */
  assertFromApp(event: IpcMainInvokeEvent): void
  /** assertFromApp, then the app's window. */
  senderWindow(event: IpcMainInvokeEvent): BaseWindow
}

export function createSenderCheck(appUrl: string, appWindow: () => AppWindow | null): SenderCheck {
  /**
   * The frame is compared by object, so no other page in the window can pass by its URL. The app's frame must still
   * be on our page: the navigation guards should make anything else impossible, this double-checks.
   */
  function checkedWindow(event: IpcMainInvokeEvent): BaseWindow {
    const own = appWindow()
    const frame = event.senderFrame
    if (!own || !frame || frame !== own.contents.mainFrame || !isAppUrl(frame.url, appUrl)) {
      log.warn(`Refused an IPC request from ${frame?.url || 'an unknown frame'}`)
      throw new Error('Request refused')
    }
    return own.window
  }

  return {
    assertFromApp: (event) => void checkedWindow(event),
    senderWindow: checkedWindow
  }
}
