import { app, ipcMain } from 'electron'
import { z } from 'zod'
import { apiKeyActions, ipcChannels } from '../../shared/ipc'
import { summonHotkeys } from '../../shared/settings'
import { log } from '../logger'
import type { IpcDeps } from './index'
import type { SenderCheck } from './sender'

const apiKeyActionSchema = z.enum(apiKeyActions)
const summonHotkeySchema = z.enum(summonHotkeys).nullable()

export function registerAppIpc(
  { apiKey, summonHotkey }: Pick<IpcDeps, 'apiKey' | 'summonHotkey'>,
  sender: SenderCheck
): void {
  ipcMain.handle(ipcChannels.appQuit, (event) => {
    sender.assertFromApp(event)
    app.quit()
  })

  // The key itself is never logged, here or in the window.
  ipcMain.handle(ipcChannels.appApiKey, async (event, action: unknown): Promise<string> => {
    sender.assertFromApp(event)
    const parsed = apiKeyActionSchema.safeParse(action)
    if (!parsed.success) {
      log.warn('Refused an unknown api key action', action)
      throw new Error('Unknown action')
    }
    try {
      return await apiKey.get(parsed.data)
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : 'Could not reach core', { cause: error })
    }
  })

  ipcMain.handle(ipcChannels.appSummonHotkey, async (event, hotkey: unknown): Promise<boolean> => {
    sender.assertFromApp(event)
    const parsed = summonHotkeySchema.safeParse(hotkey)
    if (!parsed.success) {
      log.warn('Refused an unknown shortcut', hotkey)
      throw new Error('Unknown shortcut')
    }
    return summonHotkey.set(parsed.data)
  })
}
