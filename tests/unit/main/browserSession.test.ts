// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createBrowserSession, type BrowserSession } from '../../../src/main/browser/session'
import type { RelayClient } from '../../../src/main/core/relayClient'
import { createFakeSession, type FakeSession } from '../fakeSession'

const electronUserAgent =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) OpenVatra/0.0.0 Chrome/150.0.7871.46 Electron/45.8.2 Safari/537.36'

type Relay = Awaited<ReturnType<RelayClient['start']>>

interface Setup {
  fake: FakeSession
  browser: BrowserSession
  start: ReturnType<typeof vi.fn<RelayClient['start']>>
  stop: ReturnType<typeof vi.fn<RelayClient['stop']>>
  onFile: ReturnType<typeof vi.fn<(contentsId: number, url: string) => void>>
  /** The port of the proxy that is set now. */
  port(): number
}

/** Every start gives another relay: port 5001 with `pw1`, then 5002 with `pw2`. */
function setup(): Setup {
  const fake = createFakeSession()
  let started = 0
  const start = vi.fn<RelayClient['start']>(async () => {
    started++
    return { port: 5000 + started, password: `pw${started}` }
  })
  const stop = vi.fn<RelayClient['stop']>(async () => undefined)
  const onFile = vi.fn<(contentsId: number, url: string) => void>()
  const browser = createBrowserSession({
    session: fake.session,
    relay: { start, stop },
    userAgent: electronUserAgent,
    onFile
  })
  const port = (): number => {
    const rules = fake.proxies.at(-1)?.proxyRules ?? ''
    const [, http, https] = /^http=127\.0\.0\.1:(\d+);https=127\.0\.0\.1:(\d+)$/.exec(rules) ?? []
    expect(http).toBe(https)
    return Number(http)
  }
  return { fake, browser, start, stop, onFile, port }
}

/** A promise a test settles itself. */
function later<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

describe('permissions', () => {
  // Read from Electron's types, so a permission that is new in an update can't be missed.
  const types = readFileSync(
    new URL('../../../node_modules/electron/electron.d.ts', import.meta.url),
    'utf-8'
  )
  const named = (pattern: RegExp): string[] =>
    [...(pattern.exec(types)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(([, name]) => name ?? '')
  const requested = named(/ setPermissionRequestHandler\(handler: .*? permission: ((?:'[^']+'(?: \| )?)+)/)
  const checked = named(/ setPermissionCheckHandler\(handler: .*? permission: ((?:'[^']+'(?: \| )?)+)/)
  const devices = named(/interface DevicePermissionHandlerHandlerDetails \{[^}]*?deviceType: \(([^)]+)\)/)

  it("reads them from Electron's types", () => {
    expect(requested.length).toBeGreaterThanOrEqual(10)
    expect(checked.length).toBeGreaterThanOrEqual(10)
    expect(devices).toEqual(expect.arrayContaining(['hid', 'serial', 'usb']))
  })

  it.each(requested)('refuses a request for %s', (permission) => {
    expect(setup().fake.requestPermission(permission)).toBe(false)
  })

  it.each(checked)('refuses a check for %s', (permission) => {
    expect(setup().fake.checkPermission(permission)).toBe(false)
  })

  it.each(devices)('refuses a %s device', (deviceType) => {
    expect(setup().fake.checkDevice(deviceType)).toBe(false)
  })

  it('gives no source to a page that wants to record the screen', () => {
    expect(setup().fake.displayMedia()).toBeNull()
  })
})

describe('requests', () => {
  it.each([
    ['http://example.com/', false],
    ['https://example.com/', false],
    ['ws://example.com/', false],
    ['wss://example.com/', false],
    ['data:text/html,x', false],
    ['blob:https://example.com/1', false],
    ['chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html', true],
    ['chrome://gpu', true],
    ['file:///C:/Windows/win.ini', true],
    ['ftp://example.com/', true],
    ['ms-settings:display', true],
    ['no address', true]
  ])('%s is cancelled: %j', (url, cancel) => {
    expect(setup().fake.beforeRequest({ url }).cancel).toBe(cancel)
  })

  it.each([
    [{ 'Service-Worker': 'script' }, true],
    [{ 'service-worker': 'script' }, true],
    [{ Accept: '*/*' }, false]
  ])('with the headers %j it is cancelled: %j', (requestHeaders, cancel) => {
    expect(setup().fake.beforeSendHeaders({ requestHeaders }).cancel).toBe(cancel)
  })
})

const sandbox =
  'sandbox allow-scripts allow-same-origin allow-forms allow-popups allow-downloads allow-top-navigation-by-user-activation'
const url = 'https://example.com/a'

describe('answers', () => {
  const typeOf = (responseHeaders: Record<string, string[]>): unknown =>
    setup().fake.headersReceived({ resourceType: 'mainFrame', webContentsId: 7, url, responseHeaders })

  it.each([
    'application/pdf',
    'application/x-pdf',
    'text/pdf',
    'application/pdf; charset=utf-8',
    'application/x-pdf; charset=utf-8',
    'text/pdf; charset=utf-8',
    'Application/PDF ;charset=utf-8',
    // Chromium ends a type at these too, and takes the last of several.
    'application/pdf (x)',
    'text/html, application/pdf'
  ])('cancels %s', (type) => {
    expect(typeOf({ 'content-type': [type] })).toEqual({ cancel: true })
  })

  it('cancels a PDF named by a second header', () => {
    expect(typeOf({ 'Content-Type': ['text/html', 'application/pdf'] })).toEqual({ cancel: true })
  })

  it.each([
    'application/unknown',
    'unknown/unknown',
    '*/*',
    'application/unknown; charset=utf-8',
    'unknown/unknown; charset=utf-8',
    '*/*; charset=utf-8',
    '',
    'pdf'
  ])('reads %j as HTML', (type) => {
    expect(typeOf({ 'content-type': [type] })).toEqual({
      responseHeaders: { 'Content-Type': ['text/html'], 'Content-Security-Policy': [sandbox] }
    })
  })

  it('reads an answer without a type as HTML', () => {
    expect(typeOf({ Server: ['x'] })).toEqual({
      responseHeaders: {
        Server: ['x'],
        'Content-Type': ['text/html'],
        'Content-Security-Policy': [sandbox]
      }
    })
  })

  it.each(['text/html', 'text/html; charset=utf-8', 'image/png'])('leaves %s as it is', (type) => {
    expect(typeOf({ 'content-type': [type] })).toEqual({
      responseHeaders: { 'content-type': [type], 'Content-Security-Policy': [sandbox] }
    })
  })

  it("adds the sandbox beside a site's own policy", () => {
    const own = ["default-src 'self'", 'sandbox allow-modals']
    expect(typeOf({ 'content-type': ['text/html'], 'content-security-policy': own })).toEqual({
      responseHeaders: { 'content-type': ['text/html'], 'Content-Security-Policy': [...own, sandbox] }
    })
  })

  it('sandboxes a frame too', () => {
    const answer = setup().fake.headersReceived({
      resourceType: 'subFrame',
      url,
      responseHeaders: { 'content-type': ['text/html'] }
    })
    expect(answer.responseHeaders?.['Content-Security-Policy']).toEqual([sandbox])
  })

  it.each(['image', 'xhr', 'script', 'other'] as const)('leaves an answer to %s alone', (resourceType) => {
    const responseHeaders = { 'content-type': ['application/pdf'] }
    expect(setup().fake.headersReceived({ resourceType, url, responseHeaders })).toEqual({})
  })
})

describe('files', () => {
  const pdf = { 'content-type': ['application/pdf'] }
  const attachment = { 'content-type': ['application/zip'] }

  it("reports a PDF in a page's main frame, and not one in a frame", () => {
    const { fake, onFile } = setup()

    fake.headersReceived({ resourceType: 'subFrame', webContentsId: 7, url, responseHeaders: pdf })
    expect(onFile).not.toHaveBeenCalled()

    fake.headersReceived({ resourceType: 'mainFrame', webContentsId: 7, url, responseHeaders: pdf })
    expect(onFile).toHaveBeenCalledExactlyOnceWith(7, url)
  })

  it("prevents a download and reports it when it answered the page's main frame", () => {
    const { fake, onFile } = setup()

    fake.headersReceived({ resourceType: 'mainFrame', webContentsId: 7, url, responseHeaders: attachment })
    expect(fake.download(url, 7)).toBe(true)
    expect(onFile).toHaveBeenCalledExactlyOnceWith(7, url)
  })

  it('prevents every other download without a word', () => {
    const { fake, onFile } = setup()
    const file = 'https://example.com/file.zip'

    fake.headersReceived({ resourceType: 'mainFrame', webContentsId: 7, url, responseHeaders: {} })
    fake.headersReceived({
      resourceType: 'subFrame',
      webContentsId: 7,
      url: file,
      responseHeaders: attachment
    })
    expect(fake.download(file, 7)).toBe(true)
    expect(fake.download(url, 8)).toBe(true)
    expect(fake.download(file, null)).toBe(true)
    expect(onFile).not.toHaveBeenCalled()
  })
})

describe('the way out', () => {
  it('leads nowhere before the first connect, to the relay after it, and nowhere again at the end', async () => {
    const { fake, browser, stop, port } = setup()
    expect(port()).toBe(1)

    await browser.connect()
    expect(port()).toBe(5001)
    expect(fake.closedConnections).toBe(1)

    await browser.disconnect()
    expect(port()).toBe(1)
    expect(stop).toHaveBeenCalledOnce()
  })

  it('never lets an address past the proxy', async () => {
    const { fake, browser } = setup()
    await browser.connect()
    browser.forget()
    await browser.disconnect()

    expect(fake.proxies.length).toBeGreaterThanOrEqual(3)
    for (const { proxyBypassRules, proxyRules, mode } of fake.proxies) {
      expect(proxyBypassRules).toBe('<-loopback>')
      expect(proxyRules).not.toContain('direct')
      expect(mode).toBeUndefined()
    }
  })

  it('starts one relay for calls at the same time, and none while connected', async () => {
    const { browser, start } = setup()

    await Promise.all([browser.connect(), browser.connect()])
    await browser.connect()
    expect(start).toHaveBeenCalledOnce()
  })

  it('stays shut when the start fails, and the next connect tries again', async () => {
    const { browser, start, port } = setup()
    start.mockRejectedValueOnce(new Error('no relay'))

    await expect(browser.connect()).rejects.toThrow('no relay')
    expect(port()).toBe(1)

    await browser.connect()
    expect(port()).toBe(5001)
  })

  it('fails when the proxy cannot be set', async () => {
    const { fake, browser, port } = setup()
    fake.proxyError = new Error('no proxy')

    await expect(browser.connect()).rejects.toThrow('no proxy')
    expect(port()).toBe(1)
    expect(browser.signIn({ isProxy: true, host: '127.0.0.1', port: 5001 }, true)).toBeNull()
  })

  it('leads nowhere after forget, and the next connect asks for a new relay', async () => {
    const { browser, stop, port } = setup()
    await browser.connect()

    browser.forget()
    expect(port()).toBe(1)
    expect(stop).not.toHaveBeenCalled()

    await browser.connect()
    expect(port()).toBe(5002)
  })

  it('does not use a relay of a core that went away while it started', async () => {
    const { browser, start, port } = setup()
    const first = later<Relay>()
    start.mockReturnValueOnce(first.promise)

    const early = browser.connect()
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce())
    browser.forget()
    const next = browser.connect()
    first.resolve({ port: 4000, password: 'old' })

    await expect(early).rejects.toThrow('core went away')
    await next
    expect(port()).toBe(5001)
  })

  it('waits for a disconnect under way and then starts anew', async () => {
    const { browser, start, stop, port } = setup()
    await browser.connect()
    const stopped = later<undefined>()
    stop.mockReturnValueOnce(stopped.promise)

    const down = browser.disconnect()
    const up = browser.connect()
    await vi.waitFor(() => expect(stop).toHaveBeenCalledOnce())
    expect(start).toHaveBeenCalledOnce()
    expect(port()).toBe(1)

    stopped.resolve(undefined)
    await Promise.all([down, up])
    expect(start).toHaveBeenCalledTimes(2)
    expect(port()).toBe(5002)
  })

  it('ends a relay that was still starting at the disconnect', async () => {
    const { browser, stop, port } = setup()

    await Promise.all([browser.connect(), browser.disconnect()])
    expect(stop).toHaveBeenCalledOnce()
    expect(port()).toBe(1)
  })

  it('ignores a relay that cannot be stopped', async () => {
    const { browser, stop, port } = setup()
    await browser.connect()
    stop.mockRejectedValueOnce(new Error('core is gone'))

    await expect(browser.disconnect()).resolves.toBeUndefined()
    expect(port()).toBe(1)
  })
})

describe('sign-in', () => {
  const relay = { isProxy: true, host: '127.0.0.1', port: 5001 }

  it("answers the relay's own", async () => {
    const { browser } = setup()
    expect(browser.signIn(relay, true)).toBeNull()

    await browser.connect()
    expect(browser.signIn(relay, true)).toEqual({ user: expect.any(String), password: 'pw1' })
  })

  it.each([
    { name: "a site's", info: { ...relay, isProxy: false }, first: true },
    { name: 'another proxy port', info: { ...relay, port: 5002 }, first: true },
    { name: 'another proxy host', info: { ...relay, host: 'example.com' }, first: true },
    { name: 'a second attempt', info: relay, first: false }
  ])('answers nothing to $name', async ({ info, first }) => {
    const { browser } = setup()
    await browser.connect()
    expect(browser.signIn(info, first)).toBeNull()
  })
})

describe('traces', () => {
  it("sends plain Chrome's user agent and loads no dictionary", () => {
    const { fake } = setup()
    expect(fake.userAgent).toBe(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.7871.46 Safari/537.36'
    )
    expect(fake.spellChecker).toBe(false)
  })
})
