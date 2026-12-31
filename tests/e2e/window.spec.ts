import { spawn } from 'child_process'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { createRequire } from 'module'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page
} from '@playwright/test'
import { ggufHeader } from './ggufHeader'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

// In Node, the 'electron' package exports the path of the Electron executable.
const electronPath = createRequire(__filename)('electron') as string

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string

/** Null until the app first saves, so expect.poll keeps waiting instead of failing on a missing file. */
async function settingsOnDisk(): Promise<unknown> {
  return readFile(join(userDataDir, 'settings.json'), 'utf8').then(JSON.parse, () => null)
}

/** The pid in core.json; null until core has written it. */
async function corePid(): Promise<number | null> {
  return readFile(join(userDataDir, 'data', 'core.json'), 'utf8').then(
    (text) => (JSON.parse(text) as { pid: number }).pid,
    () => null
  )
}

async function launch(): Promise<void> {
  app = await electron.launch({ args: appArgs(userDataDir) })
  mainWindow = await app.firstWindow()
}

test.beforeAll(async () => {
  userDataDir = await createUserDataDir()
  await launch()
})

test.afterAll(async () => {
  await app.close()
  await removeUserDataDir(userDataDir)
})

test('stays invisible and unfocused, so a local run never disturbs the developer', async () => {
  const state = await app.evaluate(({ BaseWindow }) => {
    const window = BaseWindow.getAllWindows()[0]
    return { opacity: window.getOpacity(), focused: window.isFocused() }
  })
  expect(state).toEqual({ opacity: 0, focused: false })
})

test('closing the window hides it to the tray instead of quitting', async () => {
  // The window shows itself on 'did-finish-load', which can come after firstWindow() returns on a slow machine;
  // closing before that would let it show itself again right after.
  await expect
    .poll(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].isVisible()))
    .toBe(true)
  await expect.poll(() => corePid(), { timeout: 20_000 }).not.toBeNull()
  const pidBefore = await corePid()
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].close())

  const window = await app.evaluate(({ BaseWindow }) =>
    BaseWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), destroyed: w.isDestroyed() }))
  )
  expect(window).toEqual([{ visible: false, destroyed: false }])
  // The one-time notice is remembered so it won't show again (e2e runs skip the notification itself).
  await expect.poll(() => settingsOnDisk()).toMatchObject({ closeToTrayNoticeShown: true })

  // Core keeps running behind the hidden window: the same one is there when it comes back.
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].showInactive())
  expect(await corePid()).toBe(pidBefore)
  // Hidden again, for the next test to bring back.
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].hide())
})

test('a reload of the page leaves a hidden window hidden', async () => {
  const visible = await app.evaluate(async ({ BaseWindow, webContents }) => {
    const window = BaseWindow.getAllWindows()[0]
    const contents = webContents.getAllWebContents()[0]
    window.hide()
    // Added after the app's own listeners, so whatever they do on a load is done when this one runs.
    const loaded = new Promise<void>((resolve) => contents.once('did-finish-load', () => resolve()))
    contents.reload()
    await loaded
    return window.isVisible()
  })
  expect(visible).toBe(false)
})

test('a second launch brings the hidden window back', async () => {
  const second = spawn(electronPath, appArgs(userDataDir), { stdio: 'ignore' })
  await new Promise((resolve) => second.on('exit', resolve))

  await expect
    .poll(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].isVisible()))
    .toBe(true)
})

test('the page is as large as the window, also maximized and restored', async () => {
  const contentSize = (): Promise<number[]> =>
    app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].getContentSize())
  const pageSize = (): Promise<number[]> => mainWindow.evaluate(() => [innerWidth, innerHeight])
  const isMaximized = (): Promise<boolean> =>
    app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].isMaximized())

  await app.evaluate(({ BaseWindow }) =>
    BaseWindow.getAllWindows()[0].setBounds({ x: 30, y: 20, width: 920, height: 640 })
  )
  const size = await contentSize()
  expect(size).toEqual([920, 640])
  await expect.poll(pageSize).toEqual(size)

  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].maximize())
  await expect.poll(isMaximized).toBe(true)
  const maximized = await contentSize()
  expect(maximized).not.toEqual(size)
  await expect.poll(pageSize).toEqual(maximized)

  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].unmaximize())
  await expect.poll(isMaximized).toBe(false)
  expect(await contentSize()).toEqual(size)
  await expect.poll(pageSize).toEqual(size)
})

test('the window reopens where it was left', async () => {
  // Small enough for CI's 1024×768 screen, so the on-screen check keeps it as is.
  const moved = { x: 50, y: 40, width: 900, height: 600 }
  await app.evaluate(({ BaseWindow }, bounds) => BaseWindow.getAllWindows()[0].setBounds(bounds), moved)

  // Closing right away, before the save delay is over: the position must still be saved on the way out.
  await app.close()
  await launch()

  const restored = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].getNormalBounds())
  expect(restored).toEqual(moved)
})

test('the zoom survives a restart', async () => {
  // Through the app's own contents: main never sees Playwright's keyboard.
  const press = (keyCode: string): Promise<void> =>
    app.evaluate(
      ({ webContents }, keyCode) =>
        webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith('file:'))
          ?.sendInputEvent({ type: 'keyDown', keyCode, modifiers: ['control'] }),
      keyCode
    )
  const ratio = (): Promise<number> => mainWindow.evaluate(() => devicePixelRatio)
  const before = await ratio()

  await press('=')
  await press('=')
  await expect.poll(async () => (await ratio()) / before).toBeCloseTo(1.25)
  await expect.poll(() => settingsOnDisk()).toMatchObject({ zoomFactor: 1.25 })

  await app.close()
  await launch()
  await expect.poll(async () => (await ratio()) / before).toBeCloseTo(1.25)
  expect(await settingsOnDisk()).toMatchObject({ zoomFactor: 1.25 })

  await press('0')
  await expect.poll(async () => (await ratio()) / before).toBeCloseTo(1)
  await expect.poll(() => settingsOnDisk()).toMatchObject({ zoomFactor: 1 })
})

test("the sidebar's dragged width survives a restart", async () => {
  // A chat model, so that there is a message box.
  const modelsDir = await mkdtemp(join(tmpdir(), 'openvatra-e2e-models-'))
  await writeFile(join(modelsDir, 'tiny.gguf'), ggufHeader('llama'))
  await seedCoreModels(userDataDir, { modelsDir, lastModel: 'tiny' })
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(1200, 700))
  await expect.poll(() => mainWindow.evaluate(() => innerWidth)).toBeGreaterThanOrEqual(1100)
  const sidebarWidth = async (): Promise<number | undefined> =>
    (await mainWindow.locator('#sidebar').boundingBox())?.width
  const edge = (): Locator => mainWindow.getByRole('separator', { name: 'Resize sidebar' })
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  await message.focus()
  await expect.poll(sidebarWidth).toBe(224)

  const box = (await edge().boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  await mainWindow.mouse.move(x, y)
  await mainWindow.mouse.down()
  await mainWindow.mouse.move(x + 60, y, { steps: 6 })
  await mainWindow.mouse.up()

  await expect.poll(sidebarWidth).toBe(284)
  await expect(message).toBeFocused()

  await app.close()
  await launch()
  await expect.poll(sidebarWidth).toBe(284)
  await edge().dblclick()
  await expect.poll(sidebarWidth).toBe(224)
  await rm(modelsDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})
