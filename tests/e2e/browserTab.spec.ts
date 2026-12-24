// A web page in the side panel, used the way a user does. What a hostile one may not do is in browserGuards.spec.ts.
import { execFile } from 'child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'fs/promises'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ggufHeader } from './ggufHeader'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

const run = promisify(execFile)
const site = 'http://site.test'
/** The title bar and the panel's toolbar. */
const barsHeight = 78

const pages: Record<string, string> = {
  '/a': `<title>First page</title><h1>First</h1><a href="/b">to the second</a>
    <button onclick="window.open('/window')">open a window</button>`,
  '/b': '<title>Second page</title><h1>Second</h1>',
  '/window': '<title>Its own window</title><h1>Window</h1>'
}

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string
let server: Server

test.beforeAll(async () => {
  server = createServer((request, response) => {
    const body = pages[request.url ?? '']
    response.writeHead(body === undefined ? 404 : 200, { 'Content-Type': 'text/html' })
    response.end(`<!doctype html>${body ?? 'nothing here'}`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  // The panel is there once a chat model is.
  workDir = await realpath(await mkdtemp(join(tmpdir(), 'openvatra-e2e-browser-')))
  const fakeServer = join(workDir, 'fake-server.exe')
  await run('go', ['build', '-C', 'core', '-o', fakeServer, './testdata/fake-server'])
  const modelsDir = join(workDir, 'models')
  await mkdir(modelsDir)
  await writeFile(join(modelsDir, 'tiny.gguf'), ggufHeader('llama'))

  userDataDir = await createUserDataDir()
  app = await electron.launch({
    args: appArgs(userDataDir),
    env: { ...process.env, OPENVATRA_TEST_SITES: `site.test=127.0.0.1:${port}` } as Record<string, string>
  })
  mainWindow = await app.firstWindow()
  await seedCoreModels(userDataDir, { llamaServerPath: fakeServer, modelsDir })
})

test.afterAll(async () => {
  await app.close().catch(() => undefined)
  server.close()
  server.closeAllConnections()
  await removeUserDataDir(userDataDir)
  await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

interface Layer {
  url: string
  bounds: { x: number; y: number; width: number; height: number }
}

/** The window's layers, the lowest first, and its size. */
const layers = (): Promise<{ layers: Layer[]; width: number; height: number }> =>
  app.evaluate(({ BaseWindow, WebContentsView }) => {
    const { contentView } = BaseWindow.getAllWindows()[0]
    const { width, height } = contentView.getBounds()
    const layers = contentView.children.map((view) => ({
      url: view instanceof WebContentsView ? view.webContents.getURL() : '',
      bounds: view.getBounds()
    }))
    return { layers, width, height }
  })
/** Where the page is among the window's layers: over the app, under it, or not there. */
const layerOf = async (url: string): Promise<'over' | 'under' | 'none'> => {
  const { layers: all } = await layers()
  const at = all.findIndex((layer) => layer.url === url)
  return at < 0 ? 'none' : at === 0 ? 'under' : 'over'
}

const pageAt = async (url: string): Promise<Page> => {
  await expect.poll(() => app.windows().some((window) => window.url() === url)).toBe(true)
  return app.windows().find((window) => window.url() === url) as Page
}

/** What of the app has a background near the bottom of the page's place: it would hide a page that lies under the app. */
const drawnOverPage = (): Promise<string[]> =>
  mainWindow.evaluate(() => {
    const { right, bottom } = document.querySelector('[role="tabpanel"]')!.getBoundingClientRect()
    return document
      .elementsFromPoint(right - 40, bottom - 40)
      .filter((element) => getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)')
      .map((element) => element.outerHTML.slice(0, 80))
  })

/** Presses a key in the page. Not Playwright's keyboard: main never sees the keys it sends. */
const pressIn = (url: string, keyCode: string, modifier: 'alt' | 'control'): Promise<void> =>
  app.evaluate(
    ({ webContents }, { url, keyCode, modifier }) =>
      webContents
        .getAllWebContents()
        .find((contents) => contents.getURL() === url)
        ?.sendInputEvent({ type: 'keyDown', keyCode, modifiers: [modifier] }),
    { url, keyCode, modifier }
  )

test('a web page opens in the side panel, is steered from there and goes under the menus', async () => {
  const panel = mainWindow.getByRole('region', { name: 'Side panel' })
  const address = panel.getByRole('textbox', { name: 'Address' })
  const tab = (name: string): ReturnType<Page['getByRole']> => panel.getByRole('tab', { name, exact: true })
  const button = (name: string): ReturnType<Page['getByRole']> =>
    panel.getByRole('button', { name, exact: true })

  await test.step('an address typed in a new tab opens there', async () => {
    await mainWindow.getByRole('button', { name: 'Side panel' }).click()
    await button('New tab').click()
    await button('Open a web page').click()
    await expect(address).toBeFocused()
    await address.fill(`${site}/a`)
    await address.press('Enter')

    await expect(tab('First page')).toHaveAttribute('aria-selected', 'true')
    await expect(address).toHaveValue(`${site}/a`)
  })

  await test.step('the page fills its place, below the bars and to the edges of the window', async () => {
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')
    const box = await panel
      .getByRole('tabpanel')
      .locator('> div')
      .last()
      .evaluate((element) => {
        const { x, y, width, height } = element.getBoundingClientRect()
        return { x, y, width, height }
      })
    const { layers: all, width, height } = await layers()
    const bounds = all.at(-1)!.bounds

    expect(bounds).toEqual(box)
    expect(bounds.y).toBe(barsHeight)
    expect([bounds.x + bounds.width, bounds.y + bounds.height]).toEqual([width, height])
  })

  const page = await pageAt(`${site}/a`)
  const chatBefore = await mainWindow.getByRole('main').innerText()

  await test.step('a link is followed, and Back and Alt+Left lead back', async () => {
    await page.getByRole('link', { name: 'to the second' }).click()
    await expect(address).toHaveValue(`${site}/b`)
    await expect(tab('Second page')).toBeVisible()
    await button('Back').click()
    await expect(address).toHaveValue(`${site}/a`)

    await page.getByRole('link', { name: 'to the second' }).click()
    await expect(address).toHaveValue(`${site}/b`)
    await pressIn(`${site}/b`, 'Left', 'alt')
    await expect(address).toHaveValue(`${site}/a`)
    expect(await mainWindow.getByRole('main').innerText()).toBe(chatBefore)
    await expect(panel).toBeVisible()
  })

  await test.step('the menu lies over the page, which goes on under it', async () => {
    await button('More').click()
    await expect(mainWindow.getByRole('menuitem', { name: 'Copy link' })).toBeVisible()
    await expect.poll(() => layerOf(`${site}/a`)).toBe('under')
    expect(await drawnOverPage()).toEqual([])
    await mainWindow.keyboard.press('Escape')
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')
  })

  await test.step('expanded, it covers the chat, which does not show through', async () => {
    await button('Expand side panel').click()
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')
    await expect(mainWindow.locator('main')).toBeHidden()
    expect(await drawnOverPage()).toEqual([])
    await button('Shrink side panel').click()
    await expect(mainWindow.locator('main')).toBeVisible()
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')
  })

  await test.step('shortcuts pressed in the page are the app’s', async () => {
    await pressIn(`${site}/a`, 'k', 'control')
    const palette = mainWindow.getByRole('dialog', { name: 'Command palette' })
    await expect(palette).toBeVisible()
    await mainWindow.keyboard.press('Escape')
    await expect(palette).toBeHidden()

    await mainWindow.getByRole('textbox', { name: 'Message' }).focus()
    await pressIn(`${site}/a`, 'l', 'control')
    await expect(address).toBeFocused()
  })

  await test.step('a window the page opens is another tab', async () => {
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')
    await page.getByRole('button', { name: 'open a window' }).click()
    await expect(tab('Its own window')).toHaveAttribute('aria-selected', 'true')
    await expect(address).toHaveValue(`${site}/window`)
    await expect(tab('First page')).toBeVisible()
  })

  await test.step('a site that is not there says so', async () => {
    await address.fill('http://gone.test/')
    await address.press('Enter')
    await expect(panel.getByRole('heading', { name: "Couldn't open this page" })).toBeVisible()
    await expect(panel.getByRole('alert')).toContainText("gone.test didn't answer.")
    expect((await layers()).layers).toHaveLength(1)
  })

  await test.step('closing the tabs closes their pages', async () => {
    await button('Close gone.test').click()
    await button('Close First page').click()
    await expect(panel).toBeHidden()
    const open = (): Promise<string[]> =>
      app.evaluate(({ webContents }) => webContents.getAllWebContents().map((contents) => contents.getURL()))
    await expect.poll(open).toEqual([mainWindow.url()])
  })
})
