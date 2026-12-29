// @vitest-environment node
import type { SaveDialogOptions } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Pages } from '../../../src/main/browser/pages'
import { registerBrowserIpc } from '../../../src/main/ipc/browser'
import { createSenderCheck } from '../../../src/main/ipc/sender'
import type { AppWindow } from '../../../src/main/window'

const { handlers, openExternal, showSaveDialog, writeFile, warn } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  openExternal: vi.fn<(url: string) => Promise<void>>(),
  showSaveDialog:
    vi.fn<
      (window: unknown, options: SaveDialogOptions) => Promise<{ canceled: boolean; filePath: string }>
    >(),
  writeFile: vi.fn<(path: string, data: Buffer) => Promise<void>>(),
  warn: vi.fn<(...args: unknown[]) => void>()
}))
// Electron isn't there in a unit test, and electron-log needs it.
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) =>
      void handlers.set(channel, handler)
  },
  shell: { openExternal },
  app: { getPath: (name: string) => `C:\\Users\\ana\\${name}` },
  dialog: { showSaveDialog }
}))
vi.mock('fs/promises', () => ({ writeFile }))
vi.mock('../../../src/main/logger', () => ({ log: { warn } }))

const appUrl = 'file:///C:/OpenVatra/index.html'
const appFrame = { url: appUrl }
const appWindow = { window: {}, contents: { mainFrame: appFrame } } as unknown as AppWindow
const address = 'https://example.com/a'
const rect = { x: 600, y: 100, width: 300, height: 400 }

function fakePages(): Pages {
  return {
    open: vi.fn<Pages['open']>(async () => undefined),
    place: vi.fn<Pages['place']>(),
    hide: vi.fn<Pages['hide']>(),
    cover: vi.fn<Pages['cover']>(),
    close: vi.fn<Pages['close']>(),
    closeAll: vi.fn<Pages['closeAll']>(),
    back: vi.fn<Pages['back']>(),
    forward: vi.fn<Pages['forward']>(),
    reload: vi.fn<Pages['reload']>(),
    stop: vi.fn<Pages['stop']>(),
    audible: vi.fn<Pages['audible']>(),
    setMuted: vi.fn<Pages['setMuted']>(),
    setZoom: vi.fn<Pages['setZoom']>(),
    setViewport: vi.fn<Pages['setViewport']>(),
    appZoomed: vi.fn<Pages['appZoomed']>(),
    capture: vi.fn<Pages['capture']>(async () => Buffer.from('png')),
    keepCookies: vi.fn<Pages['keepCookies']>(async () => undefined),
    clearData: vi.fn<Pages['clearData']>(async () => undefined),
    addressOf: vi.fn<Pages['addressOf']>(() => address),
    fileAnswered: vi.fn<Pages['fileAnswered']>(),
    readFile: vi.fn<Pages['readFile']>(async () => new ArrayBuffer(3))
  }
}

let pages: Pages
let current: Pages | null

beforeEach(() => {
  handlers.clear()
  openExternal.mockReset().mockResolvedValue(undefined)
  showSaveDialog.mockReset().mockResolvedValue({ canceled: false, filePath: 'D:\\ana\\shot.png' })
  writeFile.mockReset().mockResolvedValue(undefined)
  warn.mockReset()
  pages = fakePages()
  current = pages
  registerBrowserIpc(
    { browser: () => current },
    createSenderCheck(appUrl, () => appWindow)
  )
})

/** What the page's `invoke` would settle with. */
async function invoke(channel: string, args: unknown[], senderFrame: unknown = appFrame): Promise<unknown> {
  const handler = handlers.get(channel)
  if (!handler) throw new Error(`Nothing answers ${channel}`)
  return handler({ senderFrame }, ...args)
}

function expectNothingCalled(): void {
  for (const call of Object.values(pages)) expect(call).not.toHaveBeenCalled()
  expect(openExternal).not.toHaveBeenCalled()
  expect(showSaveDialog).not.toHaveBeenCalled()
}

const calls: { channel: string; method: keyof Pages; args: unknown[] }[] = [
  { channel: 'browser:open', method: 'open', args: [1, address] },
  { channel: 'browser:place', method: 'place', args: [1, rect] },
  { channel: 'browser:hide', method: 'hide', args: [] },
  { channel: 'browser:cover', method: 'cover', args: [true] },
  { channel: 'browser:audible', method: 'audible', args: [[1, 2]] },
  { channel: 'browser:close', method: 'close', args: [1] },
  { channel: 'browser:back', method: 'back', args: [1] },
  { channel: 'browser:forward', method: 'forward', args: [1] },
  { channel: 'browser:reload', method: 'reload', args: [1] },
  { channel: 'browser:stop', method: 'stop', args: [1] },
  { channel: 'browser:open-in-browser', method: 'addressOf', args: [1] },
  { channel: 'browser:read-file', method: 'readFile', args: [1] },
  { channel: 'browser:save-screenshot', method: 'capture', args: [1] },
  { channel: 'browser:set-muted', method: 'setMuted', args: [1, true] },
  { channel: 'browser:set-zoom', method: 'setZoom', args: [1, 0.5] },
  { channel: 'browser:set-viewport', method: 'setViewport', args: [1, 'phone'] },
  { channel: 'browser:clear-data', method: 'clearData', args: [] }
]

it('has a case below for every channel', () => {
  expect([...handlers.keys()].sort()).toEqual(calls.map(({ channel }) => channel).sort())
})

describe.each(calls)('$channel', ({ channel, method, args }) => {
  it('reaches the pages', async () => {
    await invoke(channel, args)
    expect(pages[method]).toHaveBeenCalledExactlyOnceWith(...args)
    expect(warn).not.toHaveBeenCalled()
  })

  it('refuses a foreign sender', async () => {
    // Its address is the app's, but it is another frame.
    await expect(invoke(channel, args, { url: appUrl })).rejects.toThrow('Request refused')
    expectNothingCalled()
  })

  it('refuses while there is no window', async () => {
    current = null
    await expect(invoke(channel, args)).rejects.toThrow('Unknown page')
    expectNothingCalled()
  })
})

const tabCalls = calls.filter(({ args }) => args[0] === 1)
const badTabs = [0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1]

describe('bad arguments', () => {
  it.each(tabCalls.flatMap(({ channel, args }) => badTabs.map((tab) => ({ channel, tab, args }))))(
    '$channel refuses the tab $tab',
    async ({ channel, tab, args }) => {
      await expect(invoke(channel, [tab, ...args.slice(1)])).rejects.toThrow('Unknown page')
      expectNothingCalled()
    }
  )

  it.each<{ name: string; channel: string; args: unknown[] }>([
    { name: 'an address of 8,193 characters', channel: 'browser:open', args: [1, address.padEnd(8193, 'a')] },
    { name: 'a file', channel: 'browser:open', args: [1, 'file:///C:/secret.txt'] },
    { name: 'a user name', channel: 'browser:open', args: [1, 'https://secret@example.com/'] },
    { name: 'an address that is no text', channel: 'browser:open', args: [1, { secret: 1 }] },
    { name: 'NaN', channel: 'browser:place', args: [1, { ...rect, x: NaN }] },
    { name: 'Infinity', channel: 'browser:place', args: [1, { ...rect, width: Infinity }] },
    { name: 'no height', channel: 'browser:place', args: [1, { x: 1, y: 1, width: 1 }] },
    { name: '1,001 tabs', channel: 'browser:audible', args: [Array.from({ length: 1001 }, (_, i) => i + 1)] },
    { name: 'a bad tab among good ones', channel: 'browser:audible', args: [[1, 0]] },
    { name: 'a cover that is no boolean', channel: 'browser:cover', args: ['secret'] },
    { name: 'a zoom of 0.49', channel: 'browser:set-zoom', args: [1, 0.49] },
    { name: 'a zoom of 2.01', channel: 'browser:set-zoom', args: [1, 2.01] },
    { name: 'a zoom of NaN', channel: 'browser:set-zoom', args: [1, NaN] },
    { name: 'a zoom that is text', channel: 'browser:set-zoom', args: [1, '1'] },
    { name: 'an unknown viewport', channel: 'browser:set-viewport', args: [1, 'watch'] },
    { name: 'a mute that is no boolean', channel: 'browser:set-muted', args: [1, 1] }
  ])('$channel refuses $name', async ({ channel, args }) => {
    await expect(invoke(channel, args)).rejects.toThrow('Unknown page')
    expectNothingCalled()
  })

  it.each([
    { channel: 'browser:open', args: [1, 'file:///C:/secret.txt'] },
    { channel: 'browser:open', args: ['secret', address] },
    { channel: 'browser:cover', args: ['secret'] },
    { channel: 'browser:set-muted', args: [1, 'secret'] },
    { channel: 'browser:set-zoom', args: [1, 'secret'] },
    { channel: 'browser:set-viewport', args: [1, 'secret'] }
  ])('$channel logs $args without the value', async ({ channel, args }) => {
    await expect(invoke(channel, args)).rejects.toThrow('Unknown page')
    expect(warn).toHaveBeenCalledOnce()
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret|example/)
  })

  it('takes an address of 8,192 characters and 1,000 tabs', async () => {
    const longest = address.padEnd(8192, 'a')
    const tabs = Array.from({ length: 1000 }, (_, i) => i + 1)
    await invoke('browser:open', [1, longest])
    await invoke('browser:audible', [tabs])
    expect(pages.open).toHaveBeenCalledExactlyOnceWith(1, longest)
    expect(pages.audible).toHaveBeenCalledExactlyOnceWith(tabs)
  })
})

describe('save a screenshot', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date(2026, 0, 2, 3, 4, 5), toFake: ['Date'] }))
  afterEach(() => void vi.useRealTimers())

  it('writes the picture where the user says', async () => {
    expect(await invoke('browser:save-screenshot', [1])).toBe(true)
    expect(showSaveDialog).toHaveBeenCalledExactlyOnceWith(
      appWindow.window,
      expect.objectContaining({
        title: 'Save screenshot',
        filters: [{ name: 'PNG image', extensions: ['png'] }]
      })
    )
    expect(writeFile).toHaveBeenCalledExactlyOnceWith('D:\\ana\\shot.png', Buffer.from('png'))
  })

  it.each([
    ['https://a.example:8443/x', 'a.example'],
    ['http://[2001:db8::1]/', '-2001-db8--1-'],
    [`https://${'a.'.repeat(80)}example/`, 'a.'.repeat(50)]
  ])('names the picture of %s after its host and the time', async (url, host) => {
    vi.mocked(pages.addressOf).mockReturnValue(url)
    await invoke('browser:save-screenshot', [1])
    expect(showSaveDialog.mock.calls[0]?.[1].defaultPath).toBe(
      `C:\\Users\\ana\\downloads\\Screenshot ${host} 2026-01-02 030405.png`
    )
  })

  it('writes nothing when the user cancels', async () => {
    showSaveDialog.mockResolvedValue({ canceled: true, filePath: '' })
    expect(await invoke('browser:save-screenshot', [1])).toBe(false)
    expect(writeFile).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('says nothing of the address when a file cannot be loaded', async () => {
    vi.mocked(pages.readFile).mockRejectedValue(new Error(`No file at ${address}`))
    await expect(invoke('browser:read-file', [1])).rejects.toThrow(/^The file of a page could not be loaded$/)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example')
  })

  it('opens no dialog when there is no picture', async () => {
    vi.mocked(pages.capture).mockRejectedValue(new Error(`No picture of ${address}`))
    await expect(invoke('browser:save-screenshot', [1])).rejects.toThrow(/^The page could not be captured$/)
    expect(showSaveDialog).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledOnce()
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example')
  })

  it('tells neither the page nor the log the path when the file cannot be written', async () => {
    writeFile.mockRejectedValue(new Error('EACCES: D:\\ana\\shot.png'))
    await expect(invoke('browser:save-screenshot', [1])).rejects.toThrow(/^The file could not be saved$/)
    expect(warn).toHaveBeenCalledOnce()
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/ana|shot|example/)
  })
})

it('says that the browsing data could not be cleared, and nothing more', async () => {
  vi.mocked(pages.clearData).mockRejectedValue(new Error(`Failed at ${address}`))
  await expect(invoke('browser:clear-data', [])).rejects.toThrow(/^The browsing data could not be cleared$/)
  expect(warn).toHaveBeenCalledOnce()
  expect(JSON.stringify(warn.mock.calls)).not.toContain('example')
})

describe('open in the default browser', () => {
  it("opens the tab's own address, whatever else is sent", async () => {
    await invoke('browser:open-in-browser', [1, 'https://evil.example/'])
    expect(pages.addressOf).toHaveBeenCalledExactlyOnceWith(1)
    expect(openExternal).toHaveBeenCalledExactlyOnceWith(address)
  })

  it.each([null, 'file:///C:/Windows/win.ini'])('opens nothing when the address is %s', async (url) => {
    vi.mocked(pages.addressOf).mockReturnValue(url)
    await expect(invoke('browser:open-in-browser', [1])).rejects.toThrow('Unknown page')
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('tells neither the page nor the log the address when Windows cannot open it', async () => {
    openExternal.mockRejectedValue(new Error(`Failed to open ${address}`))
    await expect(invoke('browser:open-in-browser', [1])).rejects.toThrow(/^The page could not be opened$/)
    expect(JSON.stringify(warn.mock.calls)).not.toContain('example')
  })
})
