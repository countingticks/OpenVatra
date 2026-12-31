import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppStore } from '@app/store/store'
import { selectSettings, settingsChanged } from '@app/store/settingsSlice'
import {
  navigated,
  routeReplaced,
  selectRoute,
  selectSidebarOpen,
  selectSidebarWidth,
  sidebarResized,
  sidebarToggled,
  wentBack
} from '@app/store/uiSlice'
import { selectConnection } from '@app/core/connectionSlice'
import { useMessages } from '@app/ui/messages'
import { defaultSettings, type Settings } from '@shared/settings'
import { fakePlatform } from '../../fakePlatform'

// Listener effects run after dispatch returns; one macrotask lets them finish.
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

const shownMessages = (): string[] => renderHook(() => useMessages()).result.current.map(({ text }) => text)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('app store', () => {
  it.each(['code', 'automations/t'])(
    'opens on Chat, as saved otherwise, when %s was saved',
    async (lastRoute) => {
      const fake = fakePlatform()
      const { store } = createAppStore({
        platform: fake.platform,
        initialSettings: { ...defaultSettings, lastRoute, theme: 'dark', sidebarOpen: false }
      })
      await settle()

      expect(selectRoute(store.getState())).toEqual({ tab: 'chat' })
      expect(selectSettings(store.getState()).theme).toBe('dark')
      expect(selectSidebarOpen(store.getState())).toBe(false)
      expect(fake.prefs.update).not.toHaveBeenCalled()
    }
  )

  it('opens on the chat that was saved', () => {
    const { store } = createAppStore({
      platform: fakePlatform().platform,
      initialSettings: { ...defaultSettings, lastRoute: 'chat/a' }
    })

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat', chatId: 'a' })
  })

  it('opens on Chat when the saved path names no route', () => {
    const { store } = createAppStore({
      platform: fakePlatform().platform,
      initialSettings: { ...defaultSettings, lastRoute: 'chat/' }
    })

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat' })
  })

  it.each(['chat/temporary', 'chat/temporary/a'])('opens on a new chat when %s was saved', (lastRoute) => {
    const { store } = createAppStore({
      platform: fakePlatform().platform,
      initialSettings: { ...defaultSettings, lastRoute }
    })

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat' })
  })

  it('saves a temporary chat as chat, before and after its first message', async () => {
    const fake = fakePlatform()
    const store = createAppStore({ platform: fake.platform }).store
    store.dispatch(navigated({ tab: 'chat', chatId: 'a' }))
    await settle()

    store.dispatch(navigated({ tab: 'chat', temporary: true }))
    await settle()
    store.dispatch(routeReplaced({ tab: 'chat', chatId: 't', temporary: true }))
    await settle()

    expect(fake.prefs.update.mock.calls).toEqual([[{ lastRoute: 'chat/a' }], [{ lastRoute: 'chat' }]])
  })

  it('saves the route path when a route is navigated to', async () => {
    const fake = fakePlatform()
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(navigated({ tab: 'chat', chatId: 'a' }))
    await settle()

    expect(fake.prefs.update).toHaveBeenCalledWith({ lastRoute: 'chat/a' })
  })

  it('saves the route a new chat is replaced with', async () => {
    const fake = fakePlatform()
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(routeReplaced({ tab: 'chat', chatId: 'c1' }))
    await settle()

    expect(fake.prefs.update).toHaveBeenCalledWith({ lastRoute: 'chat/c1' })
  })

  it('opens on Chat when nothing was saved', () => {
    const store = createAppStore({ platform: fakePlatform().platform }).store

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat' })
  })

  it('saves the new route as lastRoute on each move between chats', async () => {
    const fake = fakePlatform()
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(navigated({ tab: 'chat', chatId: 'a' }))
    await settle()
    store.dispatch(navigated({ tab: 'chat', chatId: 'b' }))
    await settle()

    expect(fake.prefs.update.mock.calls).toEqual([[{ lastRoute: 'chat/a' }], [{ lastRoute: 'chat/b' }]])
  })

  it('does not save when the open chat is opened again', async () => {
    const fake = fakePlatform()
    const store = createAppStore({
      platform: fake.platform,
      initialSettings: { ...defaultSettings, lastRoute: 'chat/a' }
    }).store

    store.dispatch(navigated({ tab: 'chat', chatId: 'a' }))
    await settle()

    expect(fake.prefs.update).not.toHaveBeenCalled()
  })

  it('still makes the move when saving fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fake = fakePlatform()
    fake.prefs.update.mockRejectedValue(new Error('disk full'))
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(navigated({ tab: 'chat', chatId: 'a' }))
    await settle()

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat', chatId: 'a' })
    expect(error).toHaveBeenCalledWith('Could not save the last route', expect.any(Error))
    expect(shownMessages()).toEqual([])
  })
})

describe('sidebar state', () => {
  it('opens the way it was left', () => {
    const { store } = createAppStore({
      platform: fakePlatform().platform,
      initialSettings: { ...defaultSettings, sidebarOpen: false }
    })

    expect(selectSidebarOpen(store.getState())).toBe(false)
  })

  it('saves whether the sidebar is open each time it is toggled', async () => {
    const fake = fakePlatform()
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(sidebarToggled())
    await settle()
    store.dispatch(sidebarToggled())
    await settle()

    expect(fake.prefs.update.mock.calls).toEqual([[{ sidebarOpen: false }], [{ sidebarOpen: true }]])
  })
})

describe("the sidebar's width", () => {
  it('starts with what the storage holds', () => {
    const fake = fakePlatform({ storage: { 'sidebar.width': '300' } })

    const { store } = createAppStore({ platform: fake.platform })

    expect(selectSidebarWidth(store.getState())).toBe(300)
  })

  it('is written to the storage at once, not to the settings, and removed with the usual one', () => {
    const fake = fakePlatform()
    const { store } = createAppStore({ platform: fake.platform })

    store.dispatch(sidebarResized(320))
    expect(fake.storage.values.get('sidebar.width')).toBe('320')

    store.dispatch(sidebarResized(null))
    expect(fake.storage.values.has('sidebar.width')).toBe(false)
    expect(fake.prefs.update).not.toHaveBeenCalled()
  })
})

describe('a sidebar state that could not be saved', () => {
  it('is only logged', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fake = fakePlatform()
    fake.prefs.update.mockRejectedValue(new Error('disk full'))
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(sidebarToggled())
    await settle()

    expect(error).toHaveBeenCalledWith('Could not save whether the sidebar is open', expect.any(Error))
    expect(shownMessages()).toEqual([])
  })
})

describe('changing settings', () => {
  it('shows the change at once, before it is saved', () => {
    // A save that never finishes: whatever the page shows now came from the optimistic update alone.
    const fake = fakePlatform()
    fake.prefs.update.mockReturnValue(new Promise(() => {}))
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(settingsChanged({ closeAction: 'quit' }))

    expect(selectSettings(store.getState()).closeAction).toBe('quit')
    expect(fake.prefs.update).toHaveBeenCalledWith({ closeAction: 'quit' })
  })

  it('takes what main saved as the truth', async () => {
    const saved = { ...defaultSettings, theme: 'dark' as const, startWithWindows: true }
    const fake = fakePlatform()
    fake.prefs.update.mockResolvedValue(saved)
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(settingsChanged({ theme: 'dark' }))
    await settle()

    expect(selectSettings(store.getState())).toEqual(saved)
  })

  it('puts the old value back when saving fails, so the page never shows a setting that is not saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fake = fakePlatform()
    fake.prefs.update.mockRejectedValue(new Error('disk full'))
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(settingsChanged({ startWithWindows: true }))
    expect(selectSettings(store.getState()).startWithWindows).toBe(true)
    await settle()

    expect(selectSettings(store.getState()).startWithWindows).toBe(false)
    expect(shownMessages()).toEqual(["Couldn't save the setting. Try again."])
  })
})

describe('settings pushed by main', () => {
  it('a push from main replaces the settings slice', () => {
    const fake = fakePlatform()
    const store = createAppStore({ platform: fake.platform }).store
    const pushed: Settings = { ...defaultSettings, showAdvancedModels: true }

    fake.prefs.emit(pushed)

    expect(selectSettings(store.getState())).toEqual(pushed)
  })

  it('a push leaves what is open and the sidebar as they are', () => {
    const fake = fakePlatform()
    const store = createAppStore({ platform: fake.platform }).store
    store.dispatch(navigated({ tab: 'chat', chatId: 'a' }))
    store.dispatch(sidebarToggled())

    fake.prefs.emit({ ...defaultSettings, lastRoute: 'chat/b', sidebarOpen: true })

    expect(selectRoute(store.getState())).toEqual({ tab: 'chat', chatId: 'a' })
    expect(selectSidebarOpen(store.getState())).toBe(false)
  })
})

describe('back and forward', () => {
  it('remembers where Back lands as the last route, so the app reopens there', async () => {
    const fake = fakePlatform()
    const store = createAppStore({ platform: fake.platform }).store
    store.dispatch(navigated({ tab: 'chat', chatId: 'a' }))
    await settle()

    store.dispatch(wentBack())
    await settle()

    expect(fake.prefs.update.mock.calls).toEqual([[{ lastRoute: 'chat/a' }], [{ lastRoute: 'chat' }]])
  })

  it('saves nothing when there is nowhere to go back to', async () => {
    const fake = fakePlatform()
    const store = createAppStore({ platform: fake.platform }).store

    store.dispatch(wentBack())
    await settle()

    expect(fake.prefs.update).not.toHaveBeenCalled()
  })

  it('starts each launch with an empty history', () => {
    const { store } = createAppStore({
      platform: fakePlatform().platform,
      initialSettings: { ...defaultSettings, lastRoute: 'chat/a' }
    })

    expect(store.getState().ui).toMatchObject({ route: { tab: 'chat', chatId: 'a' }, back: [], forward: [] })
  })
})

describe('core', () => {
  it('a store alone does not follow core: a ready push leaves the connection null', () => {
    const fake = fakePlatform()
    const { store } = createAppStore({ platform: fake.platform })

    fake.core.emit({
      status: 'ready',
      port: 53121,
      version: '1.0.0',
      connection: { baseUrl: 'http://127.0.0.1:53121', token: 'a'.repeat(64) }
    })

    expect(selectConnection(store.getState())).toBeNull()
  })
})
