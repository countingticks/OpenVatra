// A web page in the side panel, used the way a user does. What a hostile one may not do is in browserGuards.spec.ts.
import { execFile } from 'child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'fs/promises'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page
} from '@playwright/test'
import type { WebContentsView } from 'electron'
import { ggufHeader } from './ggufHeader'
import { minimalPdf } from './pdfFixture'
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

/** Large, so that it takes a while to open, as real ones do. */
const paper = minimalPdf(['A paper from the web', 'Its second page', 'x'.repeat(40_000_000)])

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string
let server: Server

test.beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/paper.pdf') {
      response.writeHead(200, { 'Content-Type': 'application/pdf' })
      return void response.end(paper)
    }
    if (request.url === '/notes.txt') {
      response.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Disposition': 'attachment' })
      return void response.end('A line of the notes\n'.repeat(500))
    }
    if (request.url === '/table') {
      response.writeHead(200, {
        'Content-Type': 'text/csv',
        'Content-Disposition': 'attachment; filename="prices.csv"'
      })
      return void response.end('Name,Price\nTea,3\n')
    }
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

/**
 * What of the app has a background at a point of the page, by default near the bottom of the panel: it would hide a page
 * that lies under the app.
 */
const drawnOverPage = (point?: { x: number; y: number }): Promise<string[]> =>
  mainWindow.evaluate((point) => {
    const { right, bottom } = document.querySelector('[role="tabpanel"]')!.getBoundingClientRect()
    return document
      .elementsFromPoint(point?.x ?? right - 40, point?.y ?? bottom - 40)
      .filter((element) => getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)')
      .map((element) => element.outerHTML.slice(0, 80))
  }, point)

/** Asks the page itself: Playwright's page may set a size of its own. */
const inPage = <T>(url: string, code: string): Promise<T | null> =>
  app.evaluate(
    async ({ webContents }, { url, code }) => {
      const contents = webContents.getAllWebContents().find((candidate) => candidate.getURL() === url)
      return contents ? await contents.executeJavaScript(code) : null
    },
    { url, code }
  ) as Promise<T | null>

type Box = Layer['bounds']

/** Where the panel's content and the page's place in it are. */
const boxes = (): Promise<{ content: Box; place: Box }> =>
  mainWindow.evaluate(() => {
    const content = document.querySelector('[role="tabpanel"]')!
    const box = (element: Element): Box => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return { x, y, width, height }
    }
    return { content: box(content), place: box(content.lastElementChild!) }
  })

const boundsOf = async (url: string): Promise<Box> =>
  (await layers()).layers.find((layer) => layer.url === url)!.bounds

/** How far the two are apart, on the side where that is most. */
const apart = (a: Box, b: Box): number =>
  Math.max(
    Math.abs(a.x - b.x),
    Math.abs(a.y - b.y),
    Math.abs(a.width - b.width),
    Math.abs(a.height - b.height)
  )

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
    type Noted = WebContentsView & { noted?: Box[] }
    // Each place main gives the page's view, noted on the view itself.
    await app.evaluate(({ BaseWindow, WebContentsView }, url) => {
      const view = BaseWindow.getAllWindows()[0].contentView.children.find(
        (child): child is Noted => child instanceof WebContentsView && child.webContents.getURL() === url
      )!
      view.noted = []
      view.setBounds = (bounds) => {
        view.noted!.push(bounds)
        Object.getPrototypeOf(view).setBounds.call(view, bounds)
      }
    }, `${site}/a`)
    const noted = (): Promise<Box[]> =>
      app.evaluate(({ BaseWindow, WebContentsView }, url) => {
        const view = BaseWindow.getAllWindows()[0].contentView.children.find(
          (child): child is Noted => child instanceof WebContentsView && child.webContents.getURL() === url
        )
        return view?.noted ?? []
      }, `${site}/a`)
    let before = 0
    /** Main was told one place since the last time, the one the page has now. */
    const toldOnce = async (): Promise<void> => {
      await expect.poll(async () => (await noted()).length).toBeGreaterThan(before)
      // One more would come with the next frames.
      await mainWindow.evaluate(async () => {
        for (let frames = 0; frames < 3; frames++) await new Promise(requestAnimationFrame)
      })
      const all = await noted()
      expect(all).toHaveLength(before + 1)
      expect(apart(all[before], (await boxes()).place)).toBeLessThanOrEqual(1)
      before = all.length
    }

    await button('Expand side panel').click()
    await toldOnce()
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')
    await expect(mainWindow.locator('main')).toBeHidden()
    expect(await drawnOverPage()).toEqual([])
    for (let times = 0; times < 2; times++) {
      await mainWindow.keyboard.press('Control+b')
      await toldOnce()
    }
    await button('Shrink side panel').click()
    await toldOnce()
    await expect(mainWindow.locator('main')).toBeVisible()
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')

    await app.evaluate(({ BaseWindow, WebContentsView }, url) => {
      const view = BaseWindow.getAllWindows()[0].contentView.children.find(
        (child): child is Noted => child instanceof WebContentsView && child.webContents.getURL() === url
      )
      // The prototype's own is there again.
      if (view) Reflect.deleteProperty(view, 'setBounds')
    }, `${site}/a`)
  })

  const ratioBefore = await mainWindow.evaluate(() => devicePixelRatio)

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

  await test.step('zoomed in with the keys in the page, it keeps its place and grows along', async () => {
    const zoomedBy = (factor: number) => async (): Promise<number> => {
      const { place } = await boxes()
      const scaled = {
        x: place.x * factor,
        y: place.y * factor,
        width: place.width * factor,
        height: place.height * factor
      }
      return apart(await boundsOf(`${site}/a`), scaled)
    }
    await pressIn(`${site}/a`, '=', 'control')
    await expect.poll(() => mainWindow.evaluate(() => devicePixelRatio)).not.toBe(ratioBefore)
    await expect.poll(zoomedBy(1.1)).toBeLessThanOrEqual(1)
    await pressIn(`${site}/a`, '0', 'control')
    await expect.poll(() => mainWindow.evaluate(() => devicePixelRatio)).toBe(ratioBefore)
    await expect.poll(zoomedBy(1)).toBeLessThanOrEqual(1)
  })

  const item = (name: RegExp): ReturnType<Page['getByRole']> => mainWindow.getByRole('menuitem', { name })
  const choose = async (viewport: RegExp): Promise<void> => {
    await button('More').click()
    await item(/^Viewport/).click()
    await mainWindow.getByRole('menuitemradio', { name: viewport }).click()
    await expect(mainWindow.getByRole('menu')).toHaveCount(0)
  }
  const ratio = (url: string): Promise<number | null> => inPage<number>(url, 'devicePixelRatio')
  const width = (url: string): Promise<number | null> => inPage<number>(url, 'innerWidth')
  /** The view has the device's shape, lies inside the panel's content and is where the place is. */
  const expectSized = async (url: string, shape: number): Promise<void> => {
    await expect
      .poll(async () => apart(await boundsOf(url), (await boxes()).place), { message: 'view at the place' })
      .toBeLessThanOrEqual(1)
    const bounds = await boundsOf(url)
    const { content } = await boxes()
    expect(Math.abs(bounds.width / bounds.height - shape)).toBeLessThanOrEqual(0.01)
    // 6px of the content's left are the resize edge's.
    expect(bounds.x).toBeGreaterThanOrEqual(content.x + 6 + 12 - 1)
    expect(bounds.y).toBeGreaterThanOrEqual(content.y + 12 - 1)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(content.x + content.width - 12 + 1)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(content.y + content.height - 12 + 1)
  }

  await test.step('zoomed in from the menu, it stays so over a link and Back', async () => {
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')
    const before = (await ratio(`${site}/a`))!
    await button('More').click()
    await item(/^Zoom in$/).click()
    await item(/^Zoom in$/).click()
    await expect.poll(() => ratio(`${site}/a`)).toBeCloseTo(before * 1.5, 5)
    await mainWindow.keyboard.press('Escape')

    await page.getByRole('link', { name: 'to the second' }).click()
    await expect(address).toHaveValue(`${site}/b`)
    await expect.poll(() => ratio(`${site}/b`)).toBeCloseTo(before * 1.5, 5)
    await button('Back').click()
    await expect(address).toHaveValue(`${site}/a`)
    await expect.poll(() => ratio(`${site}/a`)).toBeCloseTo(before * 1.5, 5)

    await button('More').click()
    await item(/^Zoom out$/).click()
    await item(/^Zoom out$/).click()
    await expect.poll(() => ratio(`${site}/a`)).toBeCloseTo(before, 5)
    await mainWindow.keyboard.press('Escape')
  })

  await test.step('at the size of a phone, where a click on the shrunk page follows its link', async () => {
    await choose(/^Phone/)
    await expect.poll(() => width(`${site}/a`)).toBe(375)
    await expectSized(`${site}/a`, 375 / 812)

    const link = (await inPage<{ x: number; y: number }>(
      `${site}/a`,
      `(() => {
        const { x, y, width, height } = document.querySelector('a').getBoundingClientRect()
        return { x: x + width / 2, y: y + height / 2 }
      })()`
    ))!
    const scale = (await boundsOf(`${site}/a`)).width / 375
    await app.evaluate(
      ({ webContents }, { url, x, y }) => {
        const contents = webContents.getAllWebContents().find((candidate) => candidate.getURL() === url)!
        contents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
        contents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
      },
      { url: `${site}/a`, x: Math.round(link.x * scale), y: Math.round(link.y * scale) }
    )
    await expect(address).toHaveValue(`${site}/b`)
    await expect.poll(() => width(`${site}/b`)).toBe(375)
    await button('Back').click()
    await expect(address).toHaveValue(`${site}/a`)
  })

  await test.step('the menu lies over the sized page, which goes on under it', async () => {
    const { place } = await boxes()
    await button('More').click()
    await expect.poll(() => layerOf(`${site}/a`)).toBe('under')
    expect(await drawnOverPage({ x: place.x + place.width / 2, y: place.y + place.height / 2 })).toEqual([])
    await mainWindow.keyboard.press('Escape')
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')
  })

  await test.step('a screenshot is a PNG with the view’s shape', async () => {
    const file = join(userDataDir, 'screenshot.png')
    // In place of Windows' dialog, which must never show. Where it would start is the profile too: main makes
    // that the home folder of a test run, and it has no Downloads folder.
    await app.evaluate(
      ({ app, dialog }, { folder, filePath }) => {
        app.setPath('downloads', folder)
        dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog
      },
      { folder: userDataDir, filePath: file }
    )
    const bounds = await boundsOf(`${site}/a`)
    await button('More').click()
    await item(/^Save screenshot$/).click()

    // The signature, then the picture's width and height in its header.
    const read = async (): Promise<Buffer> => readFile(file).catch(() => Buffer.alloc(0))
    await expect.poll(async () => (await read()).length).toBeGreaterThan(24)
    const png = await read()
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    expect(Math.abs(png.readUInt32BE(16) / png.readUInt32BE(20) - bounds.width / bounds.height)).toBeLessThan(
      0.01
    )
  })

  await test.step('the size of a desktop fits too, and Responsive fills the place again', async () => {
    await choose(/^Desktop/)
    await expect.poll(() => width(`${site}/a`)).toBe(1280)
    await expectSized(`${site}/a`, 1280 / 800)

    await choose(/^Responsive/)
    await expect
      .poll(async () => {
        const { content } = await boxes()
        const filled = { ...content, x: content.x + 6, width: content.width - 6 }
        return apart(await boundsOf(`${site}/a`), filled)
      })
      .toBeLessThanOrEqual(1)
    await expect.poll(async () => width(`${site}/a`)).toBeGreaterThan(375)
  })

  await test.step('a window the page opens is another tab', async () => {
    await expect.poll(() => layerOf(`${site}/a`)).toBe('over')
    await page.getByRole('button', { name: 'open a window' }).click()
    await expect(tab('Its own window')).toHaveAttribute('aria-selected', 'true')
    await expect(address).toHaveValue(`${site}/window`)
    await expect(tab('First page')).toBeVisible()
  })

  await test.step('a PDF and a table open in the tab, and a page after them', async () => {
    await address.fill(`${site}/paper.pdf`)
    await address.press('Enter')
    await expect(tab('paper.pdf')).toBeVisible()
    await expect(panel.getByRole('group', { name: 'Page 1 of 3' })).toContainText('A paper from the web')
    await expect(address).toHaveValue(`${site}/paper.pdf`)
    expect((await layers()).layers).toHaveLength(1)

    // Closed and opened again, a file is where it was left.
    const content = panel.getByRole('tabpanel')
    const top = (): Promise<number> => content.evaluate((element) => Math.round(element.scrollTop))
    const toggle = mainWindow.getByRole('button', { name: 'Side panel', exact: true })
    const expectKept = async (shown: Locator): Promise<void> => {
      // A page that is measured in the same frame puts the view back.
      await expect(async () => {
        await content.evaluate((element) => element.scrollTo(0, 400))
        await mainWindow.waitForTimeout(200)
        expect(Math.abs((await top()) - 400)).toBeLessThanOrEqual(2)
      }).toPass()
      await toggle.click()
      // At rest the file is gone, and its worker with it.
      await expect(mainWindow.locator('.side-panel[data-rest]')).toBeAttached()
      await expect(shown).toHaveCount(0)
      await toggle.click()
      await expect(shown).toBeAttached()
      await expect.poll(async () => Math.abs((await top()) - 400)).toBeLessThanOrEqual(1)
    }
    await expectKept(panel.getByRole('group', { name: 'Page 1 of 3' }))
    await address.fill(`${site}/notes.txt`)
    await address.press('Enter')
    await expect(tab('notes.txt')).toBeVisible()
    await expectKept(content.getByText('A line of the notes').first())

    await address.fill(`${site}/table`)
    await address.press('Enter')
    await expect(tab('prices.csv')).toBeVisible()
    await expect(panel.getByRole('cell', { name: 'Tea' })).toBeVisible()

    await address.fill(`${site}/window`)
    await address.press('Enter')
    await expect(tab('Its own window')).toBeVisible()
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
