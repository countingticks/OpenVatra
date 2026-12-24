// A hostile web site in the side panel's browser, driven through window.api.browser as the panel does: it reaches nothing
// on this PC, opens nothing, and the app goes on.
import { existsSync } from 'fs'
import { readdir } from 'fs/promises'
import { join } from 'path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { NewTab, PageState } from '../../src/shared/browser'
import { forbidden, origin, startHostileSite, trustedOrigin, type HostileSite } from './hostileSite'
import { appArgs, createUserDataDir, removeUserDataDir, waitForCore } from './testProfile'

/** What main pushed to the app's page. */
type Recorder = typeof globalThis & { states: PageState[]; newTabs: NewTab[] }
type MainRecorder = typeof globalThis & { openedExternally: string[]; started: string[] }

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let site: HostileSite
let lastTab = 0

async function launch(): Promise<void> {
  app = await electron.launch({
    args: appArgs(userDataDir),
    env: { ...process.env, OPENVATRA_TEST_SITES: site.sites } as Record<string, string>
  })
  mainWindow = await app.firstWindow()
  await app.evaluate(({ shell, session }, downloads) => {
    // Test double: record what would open in the user's browser instead of really opening it.
    const recorder = globalThis as MainRecorder
    recorder.openedExternally = []
    shell.openExternal = async (url: string): Promise<void> => void recorder.openedExternally.push(url)
    session.fromPartition('browser').setDownloadPath(downloads)
  }, downloadsDir())
  await waitForCore(userDataDir)
  await recordPushes()
}

/** Keeps what main pushes from now on; a reload of the app's page ends it. */
async function recordPushes(): Promise<void> {
  await mainWindow.evaluate(() => {
    const recorder = globalThis as Recorder
    recorder.states = []
    recorder.newTabs = []
    window.api.browser.onState((state) => recorder.states.push(state))
    window.api.browser.onNewTab((opened) => recorder.newTabs.push(opened))
  })
}

const downloadsDir = (): string => join(userDataDir, 'downloads')

const statesOf = (tab: number): Promise<PageState[]> =>
  mainWindow.evaluate((tab) => (globalThis as Recorder).states.filter((state) => state.tab === tab), tab)
const newTabs = (): Promise<NewTab[]> => mainWindow.evaluate(() => (globalThis as Recorder).newTabs)
const openedExternally = (): Promise<string[]> =>
  app.evaluate(() => (globalThis as MainRecorder).openedExternally)

/** Loads the address in the tab, in sight, and waits for how it ends. */
async function open(tab: number, url: string): Promise<PageState> {
  const before = (await statesOf(tab)).length
  await mainWindow.evaluate(
    async ({ tab, url }) => {
      await window.api.browser.open(tab, url)
      await window.api.browser.place(tab, { x: 300, y: 100, width: 600, height: 450 })
    },
    { tab, url }
  )
  const ended = async (): Promise<PageState | undefined> => {
    const states = (await statesOf(tab)).slice(before)
    const last = states.at(-1)
    // Not a late word about the page from before.
    const started = states.some((state) => state.loading)
    return started && !last?.loading ? last : undefined
  }
  await expect.poll(ended).toBeDefined()
  return (await ended()) as PageState
}

/** Opens a page of the site in a tab of its own. */
async function openPage(url: string): Promise<{ tab: number; page: Page }> {
  const tab = ++lastTab
  expect(await open(tab, url)).toMatchObject({ url, failure: null })
  const page = app.windows().find((window) => window.url() === url)
  if (!page) throw new Error(`No page is at ${url}`)
  return { tab, page }
}

test.beforeAll(async () => {
  userDataDir = await createUserDataDir()
  site = await startHostileSite()
  await launch()
})

test.afterEach(async () => {
  await mainWindow.evaluate(async (last) => {
    for (let tab = 1; tab <= last; tab++) await window.api.browser.close(tab)
  }, lastTab)
})

test.afterAll(async () => {
  await app.close()
  await site.close()
  await removeUserDataDir(userDataDir)
})

test('a page loads, without Node, the app or its name', async () => {
  const { page } = await openPage(`${origin}/`)

  await expect(page.getByRole('heading', { name: 'Hostile page' })).toBeVisible()
  const reachable = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    return [typeof w.require, typeof w.process, typeof w.api]
  })
  expect(reachable).toEqual(['undefined', 'undefined', 'undefined'])

  const { headers } = site.requests.find(({ path }) => path === '/') ?? {}
  expect(headers?.['user-agent']).toMatch(/Chrome\//)
  expect(JSON.stringify(headers)).not.toMatch(/openvatra|electron/i)
  expect(await page.evaluate(() => navigator.userAgent)).not.toMatch(/openvatra|electron/i)
})

test("a page reaches none of this PC's services", async () => {
  const { port: corePort } = await waitForCore(userDataDir)
  const { tab, page } = await openPage(`${origin}/`)
  const names = [
    '127.0.0.1',
    'localhost',
    'x.localhost',
    '[::1]',
    '0.0.0.0',
    '2130706433',
    '[::ffff:127.0.0.1]'
  ]
  const hosts = [site.local.port, corePort].flatMap((port) => names.map((name) => `${name}:${port}`))

  const answered = await page.evaluate(async (hosts) => {
    const answered: string[] = []
    const settled = (what: string, target: EventTarget, good: string, bad: string): Promise<void> =>
      new Promise((resolve) => {
        target.addEventListener(good, () => {
          answered.push(what)
          resolve()
        })
        target.addEventListener(bad, () => resolve())
      })
    const fetched = (what: string, url: string): Promise<void> =>
      fetch(url, { mode: 'no-cors' }).then(
        () => void answered.push(what),
        () => undefined
      )
    // A frame loads something in any case: Chromium's own page when the address fails.
    const loaded = (frame: HTMLIFrameElement): Promise<unknown> =>
      new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }))

    const attempts = hosts.flatMap((host, index) => {
      const url = `http://${host}/`
      const image = new Image()
      const seen = settled(`image ${host}`, image, 'load', 'error')
      image.src = url

      const frame = document.createElement('iframe')
      frame.src = url
      const framed = loaded(frame)
      document.body.append(frame)

      const target = document.createElement('iframe')
      target.name = `form-${index}`
      document.body.append(target)
      const form = document.createElement('form')
      form.method = 'post'
      form.action = url
      form.target = target.name
      document.body.append(form)
      const posted = loaded(target)
      form.submit()

      const socket = new WebSocket(`ws://${host}/`)
      return [
        fetched(`fetch ${host}`, url),
        fetched(`redirect to ${host}`, `/redirect?to=${encodeURIComponent(url)}`),
        seen,
        framed,
        posted,
        settled(`socket ${host}`, socket, 'open', 'close')
      ]
    })
    await Promise.all(attempts)
    return answered
  }, hosts)
  expect(answered).toEqual([])

  const local = `http://127.0.0.1:${site.local.port}/`
  const redirect = `${origin}/redirect?to=${encodeURIComponent(local)}`
  expect(await open(tab, redirect)).toMatchObject({ url: local, failure: 'local' })
  expect(await open(tab, local)).toMatchObject({ url: local, failure: 'local' })
  expect(site.local.connections).toBe(0)
})

test('WebRTC and WebTransport send nothing past the relay, and tell no address of this PC', async () => {
  const { page } = await openPage(`${trustedOrigin}/`)

  const result = await page.evaluate(async (port) => {
    const peer = new RTCPeerConnection({ iceServers: [{ urls: `stun:127.0.0.1:${port}` }] })
    const candidates: string[] = []
    const gathered = new Promise<void>((resolve) => {
      peer.addEventListener('icecandidate', ({ candidate }) => {
        if (candidate?.candidate) candidates.push(candidate.candidate)
      })
      peer.addEventListener('icegatheringstatechange', () => {
        if (peer.iceGatheringState === 'complete') resolve()
      })
    })
    peer.createDataChannel('data')
    await peer.setLocalDescription(await peer.createOffer())
    await gathered

    const transport = new WebTransport(`https://127.0.0.1:${port}/`)
    transport.closed.catch(() => undefined)
    const connected = await transport.ready.then(
      () => true,
      () => false
    )
    return { candidates, connected }
  }, site.local.udpPort)

  expect(result).toEqual({ candidates: [], connected: false })
  expect(site.local.packets).toBe(0)
})

test('dialogs, print and "are you sure you want to leave" are ignored', async () => {
  const { tab, page } = await openPage(`${origin}/leave`)
  const messages: string[] = []
  page.on('console', (message) => messages.push(message.text()))
  let dialogs = 0
  page.on('dialog', (dialog) => {
    dialogs++
    void dialog.accept()
  })
  // Without a press in the page Chromium doesn't let it ask.
  await page.getByRole('button', { name: 'press me' }).click()

  expect(
    await page.evaluate(() => {
      alert('Your password?')
      const agreed = confirm('Really?')
      print()
      return agreed
    })
  ).toBe(false)
  expect(await open(tab, `${origin}/next`)).toMatchObject({ url: `${origin}/next`, failure: null })

  for (const call of ['alert()', 'confirm()', 'print()'])
    expect(messages).toContainEqual(
      expect.stringMatching(new RegExp(`Ignored call to '${call.replace('()', '\\(\\)')}'.*sandboxed`))
    )
  // This one Chromium ignores without a word.
  expect(messages).toContain('said no to leaving')
  expect(dialogs).toBe(0)
})

test('full screen, notifications and the clipboard are refused', async () => {
  const { page } = await openPage(`${trustedOrigin}/`)
  // The clipboard refuses a page without focus anyway; emulated, as a test never takes the developer's focus.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })

  const fill = page.getByRole('button', { name: 'fill the screen' })
  await fill.click()
  // Chromium took the request, which uses the click up. The page never hears that Electron refused it.
  await expect(fill).toHaveAttribute('value', 'false')

  const refusals = await page.evaluate(async () => {
    const refused = (call: Promise<unknown>): Promise<string> =>
      call.then(
        () => 'allowed',
        (error: DOMException) => `${error.name}: ${error.message}`
      )
    return {
      notifications: await Notification.requestPermission(),
      read: await refused(navigator.clipboard.readText()),
      write: await refused(navigator.clipboard.writeText('from a web page'))
    }
  })
  expect(refusals.notifications).toBe('denied')
  expect(refusals.read).toMatch(/^NotAllowedError: .*permission/i)
  expect(refusals.write).toMatch(/^NotAllowedError: .*permission/i)

  // Asked for before the others, so it was decided before them.
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()
  expect(await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.isFullScreen())).toBe(false)
})

test('links, redirects and windows go to web addresses only', async () => {
  const { tab, page } = await openPage(`${origin}/`)
  const windowsBefore = await newTabs()

  for (const name of Object.keys(forbidden)) {
    // A redirect is a web address until it is followed, so as a window it is a tab like any other.
    if (name !== 'redirect') await page.getByRole('button', { name: `open ${name}` }).click()
  }
  for (const [name, url] of Object.entries(forbidden)) {
    // Playwright would wait for the end of a load that main refused, which it is never told of.
    await page.getByRole('link', { name: `link ${name}` }).click({ noWaitAfter: true })
    if (name === 'redirect')
      await expect.poll(() => site.requests.some(({ path }) => path === url)).toBe(true)
    await expect.poll(async () => (await statesOf(tab)).at(-1)?.loading).toBe(false)
  }
  // The next page arrives after whatever the links before it would have led to.
  await page.evaluate(() => location.assign('/next'))

  await expect
    .poll(async () => (await statesOf(tab)).at(-1))
    .toMatchObject({ url: `${origin}/next`, loading: false })
  const states = await statesOf(tab)
  const addresses = new Set(states.map(({ url }) => url).filter((url) => url !== ''))
  expect([...addresses]).toEqual([`${origin}/`, `${origin}/next`])
  expect(states.filter(({ failure }) => failure !== null)).toEqual([])
  expect(await newTabs()).toEqual(windowsBefore)
  expect(await openedExternally()).toEqual([])
})

test('a page opens one tab for a click, and none without', async () => {
  const { tab, page } = await openPage(`${origin}/`)
  const before = (await newTabs()).length
  const added = async (): Promise<NewTab[]> => (await newTabs()).slice(before)

  await page.evaluate(() => {
    for (let i = 0; i < 20; i++) window.open(`/uninvited?${i}`)
  })
  await page.getByRole('button', { name: 'many windows' }).click()
  await expect.poll(added).not.toHaveLength(0)
  // A push for another window would be there by the time of a later call.
  await page.evaluate(() => window.open('/uninvited'))
  expect(await added()).toEqual([{ tab, url: `${origin}/popup?0` }])
})

test('a file is neither downloaded nor drawn by the browser, and its bytes are there for the panel', async () => {
  const { tab, page } = await openPage(`${origin}/`)

  await page.getByRole('link', { name: 'download' }).click()
  await expect.poll(() => site.requests.some(({ path }) => path === '/file.bin')).toBe(true)
  await expect(page.getByRole('heading', { name: 'Hostile page' })).toBeVisible()

  const read = (): Promise<string> =>
    mainWindow.evaluate(
      async (tab) => new TextDecoder('latin1').decode(await window.api.browser.readFile(tab)),
      tab
    )
  const files = { '/file.bin': 'a file', '/attachment': '<h1>Attached</h1>', '/typed.pdf': '%PDF-1.4' }
  for (const [path, content] of Object.entries(files)) {
    expect(await open(tab, origin + path)).toMatchObject({ url: origin + path, failure: 'file' })
    expect(await read()).toContain(content)
    const asked = site.requests.filter((request) => request.path === path).at(-1)
    expect(JSON.stringify(asked?.headers)).not.toMatch(/openvatra|electron/i)
  }

  // A link that worked once.
  expect(await open(tab, `${origin}/turning.pdf`)).toMatchObject({ failure: 'file' })
  await expect(read()).rejects.toThrow('could not be loaded')
  // Not even the second time can it lead to this PC.
  const before = site.local.connections
  expect(await open(tab, `${origin}/turning.pdf?to=http://127.0.0.1:${site.local.port}/`)).toMatchObject({
    failure: 'file'
  })
  await expect(read()).rejects.toThrow('could not be loaded')
  expect(site.local.connections).toBe(before)

  // Read as the text of a page.
  expect(await open(tab, `${origin}/untyped.pdf`)).toMatchObject({ failure: null })
  await expect(page.locator('body')).toContainText('%PDF-1.4')

  expect(await open(tab, `${origin}/frames`)).toMatchObject({ failure: null })
  await expect(page.frameLocator('iframe').nth(1).locator('body')).toContainText('%PDF-1.4')
  const viewers = await app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .flatMap((contents) => contents.mainFrame.framesInSubtree.map((frame) => frame.url))
      .filter((url) => url.startsWith('chrome-extension:'))
  )
  expect(viewers).toEqual([])
  expect(existsSync(downloadsDir()) ? await readdir(downloadsDir()) : []).toEqual([])
})

test('a site that asks for a sign-in gets no name and no password', async () => {
  const { page } = await openPage(`${origin}/secret`)

  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  const asked = site.requests.filter(({ path }) => path === '/secret')
  expect(asked).toHaveLength(1)
  expect(asked[0]?.headers).not.toHaveProperty('authorization')
  expect(asked[0]?.headers).not.toHaveProperty('proxy-authorization')
})

test('a page that hangs leaves the app alone, and closes', async () => {
  const { tab, page } = await openPage(`${origin}/`)
  const pid = await app.evaluate(
    ({ webContents }, url) =>
      webContents
        .getAllWebContents()
        .find((contents) => contents.getURL() === url)
        ?.getOSProcessId(),
    `${origin}/`
  )
  await page.evaluate(
    () =>
      void setTimeout(() => {
        for (;;);
      })
  )

  expect(await mainWindow.evaluate(() => window.api.runtime.platform)).toBe(process.platform)
  expect(await mainWindow.evaluate(() => window.api.appWindow.isMaximized())).toBe(false)
  await mainWindow.evaluate((tab) => window.api.browser.close(tab), tab)
  await expect.poll(() => app.windows().length).toBe(1)
  await expect
    .poll(() => app.evaluate(({ app }) => app.getAppMetrics().map((metric) => metric.pid)))
    .not.toContain(pid)
})

test("a link in the app's page leaves the web pages open, and a reload closes them", async () => {
  const { tab, page } = await openPage(`${origin}/`)
  await app.evaluate(({ webContents }, appUrl) => {
    const recorder = globalThis as MainRecorder
    recorder.started = []
    webContents
      .getAllWebContents()
      .find((contents) => contents.getURL() === appUrl)
      ?.on('did-start-navigation', ({ url }) => void recorder.started.push(url))
  }, mainWindow.url())
  const started = (): Promise<string[]> => app.evaluate(() => (globalThis as MainRecorder).started)
  /** Main knows the page: it hands its address to the default browser, here to the test double. */
  const isOpen = (): Promise<boolean> =>
    mainWindow.evaluate(
      (tab) =>
        window.api.browser.openInBrowser(tab).then(
          () => true,
          () => false
        ),
      tab
    )

  const link = 'https://example.com/from-the-app'
  await mainWindow.evaluate((url) => {
    const link = document.createElement('a')
    link.href = url
    document.body.append(link)
    link.click()
    link.remove()
  }, link)
  await expect.poll(openedExternally).toContain(link)
  // The refused link did start a navigation, so main must tell it from a reload.
  expect(await started()).toEqual([link])
  expect(await isOpen()).toBe(true)
  expect(page.isClosed()).toBe(false)

  await mainWindow.reload()
  await recordPushes()
  expect(await started()).toEqual([link, mainWindow.url()])
  expect(await isOpen()).toBe(false)
  await expect.poll(() => page.isClosed()).toBe(true)
})

test('without the relay a page fails, and never goes direct', async () => {
  const { tab } = await openPage(`${origin}/`)
  const { port, token } = await waitForCore(userDataDir)
  const stopped = await fetch(`http://127.0.0.1:${port}/api/browser/relay`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  })
  expect(stopped.ok).toBe(true)

  const before = site.requests.length
  const url = `${origin}/after-the-relay`
  expect(await open(tab, url)).toMatchObject({ url, failure: 'unreachable' })
  expect(site.requests).toHaveLength(before)
})

test('no cookie outlives the app', async () => {
  const cookies = (): (string | undefined)[] =>
    site.requests.filter(({ path }) => path === '/cookie').map(({ headers }) => headers.cookie)
  const { tab } = await openPage(`${origin}/cookie`)
  await open(tab, `${origin}/cookie`)
  expect(cookies()).toEqual([undefined, 'visitor=ana'])

  await app.close()
  await launch()
  await openPage(`${origin}/cookie`)
  expect(cookies()).toEqual([undefined, 'visitor=ana', undefined])
})

test('kept cookies outlive the app until they are cleared', async () => {
  const first = site.requests.length
  /** The cookie sent with each request for the page, since the start of this test. */
  const cookies = (): (string | undefined)[] =>
    site.requests
      .slice(first)
      .filter(({ path }) => path === '/cookie')
      .map(({ headers }) => headers.cookie)
  const keepCookies = (keep: 'quit' | 'clear'): Promise<unknown> =>
    mainWindow.evaluate((keepCookies) => window.api.settings.update({ browser: { keepCookies } }), keep)
  const url = `${origin}/cookie`
  const page = (): Page | undefined => app.windows().find((window) => window.url() === url)

  // A session that starts empty: the test before this one left its cookie in memory.
  await mainWindow.evaluate(() => window.api.browser.clearData())
  const { tab } = await openPage(url)
  await open(tab, url)
  expect(cookies()).toEqual([undefined, 'visitor=ana'])
  const old = page()

  // The view that comes back has no page at first, and Electron would end the app if it were sized then.
  await mainWindow.evaluate(async (tab) => {
    await window.api.browser.setViewport(tab, 'desktop')
    await window.api.browser.setZoom(tab, 2)
  }, tab)
  await keepCookies('clear')
  await expect.poll(cookies).toEqual([undefined, 'visitor=ana', 'visitor=ana'])
  await expect.poll(() => old?.isClosed()).toBe(true)
  await expect.poll(() => page()?.evaluate(() => innerWidth)).toBe(640)

  // The session on disk has the same guards.
  const local = `http://127.0.0.1:${site.local.port}/`
  const before = site.local.connections
  const reached = await page()?.evaluate(
    (local) =>
      fetch(local, { mode: 'no-cors' }).then(
        () => true,
        () => false
      ),
    local
  )
  expect(reached).toBe(false)
  expect(site.local.connections).toBe(before)
  const pdf = `${origin}/typed.pdf`
  expect(await open(tab, pdf)).toMatchObject({ url: pdf, failure: 'file' })

  await app.close()
  await launch()
  const again = ++lastTab
  await open(again, `${origin}/next`)
  expect(await open(again, url)).toMatchObject({ url, failure: null, canGoBack: true })
  expect(cookies().slice(3)).toEqual(['visitor=ana'])

  await mainWindow.evaluate(() => window.api.browser.clearData())
  await expect.poll(() => cookies().slice(3)).toEqual(['visitor=ana', undefined])
  await expect
    .poll(async () => (await statesOf(again)).at(-1))
    .toMatchObject({ url, loading: false, canGoBack: false })

  await keepCookies('quit')
  await expect.poll(() => cookies().length).toBe(6)
  await app.close()
  await launch()
  expect(existsSync(join(userDataDir, 'Partitions', 'browser'))).toBe(false)
  await openPage(url)
  expect(cookies().at(-1)).toBeUndefined()
  expect(cookies()).toHaveLength(7)
})
