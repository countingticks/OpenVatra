// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalApiKey } from '../../../src/main/core/localApiKey'
import { registerAppIpc } from '../../../src/main/ipc/app'
import { createSenderCheck } from '../../../src/main/ipc/sender'
import type { AppWindow } from '../../../src/main/window'
import { ipcChannels } from '../../../src/shared/ipc'

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>

const { handlers, log } = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  log: { warn: vi.fn(), info: vi.fn() }
}))
// Electron isn't there in a unit test, and electron-log needs it.
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) },
  app: { quit: vi.fn() }
}))
vi.mock('../../../src/main/logger', () => ({ log }))

const appUrl = 'file:///C:/OpenVatra/index.html'
const appFrame = { url: appUrl }
const appWindow = { window: {}, contents: { mainFrame: appFrame } } as unknown as AppWindow
const pause = vi.fn<(paused: boolean) => Promise<void>>()
const set = vi.fn<(hotkey: string | null) => Promise<boolean>>()

const invoke = async (frame: unknown, hotkey: unknown): Promise<unknown> =>
  handlers.get(ipcChannels.appSummonHotkey)?.({ senderFrame: frame }, hotkey)

beforeEach(() => {
  handlers.clear()
  log.warn.mockReset()
  set.mockReset()
  pause.mockReset().mockResolvedValue(undefined)
  registerAppIpc(
    { apiKey: {} as LocalApiKey, summonHotkey: { set, pause } },
    createSenderCheck(appUrl, () => appWindow)
  )
})

describe('app:summon-hotkey', () => {
  it.each(['Control+Alt+Space', 'Alt+Shift+F9', null])(
    'hands %j on and answers what came of it',
    async (hotkey) => {
      set.mockResolvedValue(false)

      expect(await invoke(appFrame, hotkey)).toBe(false)
      expect(set).toHaveBeenCalledWith(hotkey)
    }
  )

  it.each(['Alt+Space', 'Control+C', 42, undefined])('refuses %j', async (hotkey) => {
    await expect(invoke(appFrame, hotkey)).rejects.toThrow('Unknown shortcut')
    expect(set).not.toHaveBeenCalled()
    expect(log.warn).toHaveBeenCalled()
  })

  it('refuses a call from another frame', async () => {
    await expect(invoke({ url: appUrl }, null)).rejects.toThrow()
    expect(set).not.toHaveBeenCalled()
  })
})

describe('app:pause-summon-hotkey', () => {
  const invokePause = async (frame: unknown, paused: unknown): Promise<unknown> =>
    handlers.get(ipcChannels.appPauseSummonHotkey)?.({ senderFrame: frame }, paused)

  it.each([true, false])('hands %j on', async (paused) => {
    await invokePause(appFrame, paused)
    expect(pause).toHaveBeenCalledExactlyOnceWith(paused)
  })

  it('refuses anything else, and other frames', async () => {
    await expect(invokePause(appFrame, 'true')).rejects.toThrow('Not a boolean')
    await expect(invokePause({ url: appUrl }, true)).rejects.toThrow()
    expect(pause).not.toHaveBeenCalled()
  })
})
