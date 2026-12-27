import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Locator,
  type Page
} from '@playwright/test'
import type { Api } from '../../src/shared/ipc'
import { appArgs, createUserDataDir, removeUserDataDir } from './testProfile'

// This runs inside the app's page, where the preload put the API on `window`.
type WithApi = typeof globalThis & { api: Api }

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string

test.beforeAll(async () => {
  userDataDir = await createUserDataDir()
  app = await electron.launch({ args: appArgs(userDataDir) })
  mainWindow = await app.firstWindow()
})

test.afterAll(async () => {
  await app.close()
  await removeUserDataDir(userDataDir)
})

// The CSP only allows fonts from the app's own files. If a font were blocked, the page would silently fall back
// to a system font, so check that each bundled font really loads inside the packaged app.
for (const family of ['Geist Variable', 'Geist Mono Variable', 'Source Serif 4 Variable']) {
  test(`loads the bundled ${family} font`, async () => {
    const loaded = await mainWindow.evaluate(async (name) => {
      await document.fonts.load(`16px "${name}"`)
      return document.fonts.check(`16px "${name}"`)
    }, family)

    expect(loaded).toBe(true)
  })
}

test('uses Geist as the interface font', async () => {
  const style = await mainWindow.evaluate(() => getComputedStyle(document.body))

  expect(style.fontFamily).toMatch(/^"?Geist Variable"?/)
  expect(style.fontWeight).toBe('370')
})

// In the built app, so that a build that drops the fade's scroll timeline fails here.
test("a cut name fades, a whole one doesn't", async () => {
  const longName = 'Regulatory compliance review for the new cooperative housing development, step 2'
  await expect
    .poll(() => mainWindow.evaluate(async () => (await (window as WithApi).api.core.getState()).status), {
      timeout: 20_000
    })
    .toBe('ready')
  const sidebar = mainWindow.getByRole('navigation', { name: 'Chats' })
  // A project without chats: its name in the heading is text.
  const name = (of: string): Locator => sidebar.getByTitle(of, { exact: true })
  for (const project of [longName, 'Kitchen']) {
    await mainWindow
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'New project' })
      .click()
    const dialog = mainWindow.getByRole('dialog', { name: 'New project' })
    await dialog.getByRole('textbox', { name: 'Name' }).fill(project)
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(name(project)).toHaveAttribute('aria-current', 'page')
  }

  // The mask comes a frame after the layout.
  const fade = (of: string): Promise<{ cut: boolean; mask: boolean }> =>
    name(of).evaluate((element) => ({
      cut: element.scrollWidth > element.clientWidth,
      mask: getComputedStyle(element).maskImage !== 'none'
    }))
  const fades = async (): Promise<void> => {
    await expect.poll(() => fade(longName)).toEqual({ cut: true, mask: true })
    await expect.poll(() => fade('Kitchen')).toEqual({ cut: false, mask: false })
  }

  await fades()
  // The heading's fill stays whole.
  await expect(sidebar.getByRole('heading', { name: longName })).toHaveCSS('mask-image', 'none')

  await mainWindow.keyboard.press('Control+,')
  const settings = mainWindow.getByRole('dialog', { name: 'Settings' })
  await mainWindow.getByRole('combobox', { name: 'Animations' }).click()
  await mainWindow.getByRole('option', { name: 'Off', exact: true }).click()
  await expect(mainWindow.locator('html')).toHaveAttribute('data-motion', 'reduce')
  // The list is closed first, so that Escape reaches the dialog.
  await expect(mainWindow.getByRole('listbox')).toHaveCount(0)
  await mainWindow.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await fades()
})
