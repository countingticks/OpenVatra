// What main says about the side panel's web pages, brought into the store.
import type { Platform } from '@app/platform/platform'
import type { AppStore } from '@app/store/store'
import { pageChanged, pageOpened, selectChatPanels } from './panelSlice'

/** Follows main's pushes for as long as the window lives. */
export function followPages(platform: Platform, store: Pick<AppStore, 'dispatch' | 'getState'>): void {
  const { browser } = platform
  if (!browser) return
  browser.onState((state) => store.dispatch(pageChanged(state)))
  browser.onNewTab(({ tab, url }) => {
    const chats = Object.entries(selectChatPanels(store.getState()))
    const owner = chats.find(([, { tabs }]) => tabs.some(({ id }) => id === tab))
    if (owner) store.dispatch(pageOpened({ chat: owner[0], url }))
  })
  // All of the app's shortcuts listen on the window, so one pressed in a page is pressed there again.
  browser.onShortcut(({ key, ctrl, shift, alt }) => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        ctrlKey: ctrl,
        shiftKey: shift,
        altKey: alt,
        bubbles: true,
        cancelable: true
      })
    )
  })
}
