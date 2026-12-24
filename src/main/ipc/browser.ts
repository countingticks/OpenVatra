import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { ipcChannels } from '../../shared/ipc'
import { isPageUrl } from '../../shared/webAddress'
import type { Pages } from '../browser/pages'
import { log } from '../logger'
import type { IpcDeps } from './index'
import type { SenderCheck } from './sender'

const tabSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
const urlSchema = z.string().max(8192).refine(isPageUrl)
// zod's numbers are finite.
const rectSchema = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() })
const tabsSchema = z.array(tabSchema).max(1000)

/** The value stays out of the log: it may hold an address. */
function refuse(action: string): never {
  log.warn(`Refused to ${action} an unknown page`)
  throw new Error('Unknown page')
}

function checked<T>(schema: z.ZodType<T>, value: unknown, action: string): T {
  const parsed = schema.safeParse(value)
  return parsed.success ? parsed.data : refuse(action)
}

export function registerBrowserIpc({ browser }: Pick<IpcDeps, 'browser'>, sender: SenderCheck): void {
  /** The pages, for a request of the app's own page only. */
  const pagesFor = (event: IpcMainInvokeEvent, action: string): Pages => {
    sender.assertFromApp(event)
    return browser() ?? refuse(action)
  }

  ipcMain.handle(ipcChannels.browserOpen, async (event, tab: unknown, url: unknown): Promise<void> => {
    const pages = pagesFor(event, 'open')
    await pages.open(checked(tabSchema, tab, 'open'), checked(urlSchema, url, 'open'))
  })
  ipcMain.handle(ipcChannels.browserPlace, (event, tab: unknown, rect: unknown): void => {
    const pages = pagesFor(event, 'place')
    pages.place(checked(tabSchema, tab, 'place'), checked(rectSchema, rect, 'place'))
  })
  ipcMain.handle(ipcChannels.browserHide, (event): void => pagesFor(event, 'hide').hide())
  ipcMain.handle(ipcChannels.browserCover, (event, on: unknown): void =>
    pagesFor(event, 'cover').cover(checked(z.boolean(), on, 'cover'))
  )
  ipcMain.handle(ipcChannels.browserAudible, (event, tabs: unknown): void =>
    pagesFor(event, 'hear').audible(checked(tabsSchema, tabs, 'hear'))
  )

  const onTab = (channel: string, action: 'close' | 'back' | 'forward' | 'reload' | 'stop'): void =>
    ipcMain.handle(channel, (event, tab: unknown): void =>
      pagesFor(event, action)[action](checked(tabSchema, tab, action))
    )
  onTab(ipcChannels.browserClose, 'close')
  onTab(ipcChannels.browserBack, 'back')
  onTab(ipcChannels.browserForward, 'forward')
  onTab(ipcChannels.browserReload, 'reload')
  onTab(ipcChannels.browserStop, 'stop')

  // The UI names only the tab; the address is the one main has for it. The only way from a page to the default browser.
  ipcMain.handle(ipcChannels.browserOpenInBrowser, async (event, tab: unknown): Promise<void> => {
    const url = pagesFor(event, 'hand over').addressOf(checked(tabSchema, tab, 'hand over'))
    if (url === null || !isPageUrl(url)) return refuse('hand over')
    try {
      await shell.openExternal(url)
    } catch {
      // Without the error: it may hold the address.
      log.warn('Could not open a page in the default browser')
      throw new Error('The page could not be opened')
    }
  })
}
