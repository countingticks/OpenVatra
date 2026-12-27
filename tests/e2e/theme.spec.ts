import { readFile } from 'fs/promises'
import { join } from 'path'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { appArgs, createUserDataDir, removeUserDataDir } from './testProfile'

// This runs inside the app's page, where the preload put the API on `window`.
type PageWithApi = { api: { core: { getState(): Promise<{ status: string }> } } }

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string

async function launch(): Promise<void> {
  // Playwright pins pages to a light prefers-color-scheme by default; null lets the page see what the app sets.
  app = await electron.launch({ args: appArgs(userDataDir), colorScheme: null })
  mainWindow = await app.firstWindow()
}

async function settingsOnDisk(): Promise<unknown> {
  return readFile(join(userDataDir, 'settings.json'), 'utf8').then(JSON.parse, () => null)
}

const isDark = (): Promise<boolean> =>
  mainWindow.evaluate(() => document.documentElement.classList.contains('dark'))
const themeSource = (): Promise<string> => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)

async function chooseTheme(name: 'System' | 'Light' | 'Dark'): Promise<void> {
  await mainWindow.getByRole('combobox', { name: 'Theme' }).click()
  await mainWindow.getByRole('option', { name, exact: true }).click()
  // The list is closed before the next key press, so an Escape reaches the dialog, not the list.
  await expect(mainWindow.getByRole('listbox')).toHaveCount(0)
}

test.beforeAll(async () => {
  userDataDir = await createUserDataDir()
  await launch()
  await mainWindow.getByRole('button', { name: 'Settings' }).click()
})

test.afterAll(async () => {
  await app.close()
  await removeUserDataDir(userDataDir)
})

test('choosing Dark turns the whole window dark at once', async () => {
  await chooseTheme('Dark')

  await expect.poll(isDark).toBe(true)
  // Electron's own parts (title bar, scrollbars) follow the same switch.
  await expect.poll(themeSource).toBe('dark')
})

test('choosing Light turns it light again', async () => {
  await chooseTheme('Light')

  await expect.poll(isDark).toBe(false)
  await expect.poll(themeSource).toBe('light')
})

test('System follows the Windows mode', async () => {
  await chooseTheme('System')

  await expect.poll(themeSource).toBe('system')
  const windowsIsDark = await app.evaluate(({ nativeTheme }) => nativeTheme.shouldUseDarkColors)
  await expect.poll(isDark).toBe(windowsIsDark)
})

test('the last tab, the theme and the sidebar survive a restart', async () => {
  // Settings is still open from the tests above: pick Dark there, close it (a modal blocks the app behind it),
  // then leave the app on a project's page.
  await chooseTheme('Dark')
  await mainWindow.keyboard.press('Escape')
  await expect(mainWindow.getByRole('dialog')).toBeHidden()
  await expect
    .poll(
      () =>
        mainWindow.evaluate(
          async () => (await (window as unknown as PageWithApi).api.core.getState()).status
        ),
      {
        timeout: 20_000
      }
    )
    .toBe('ready')
  await mainWindow
    .getByRole('navigation', { name: 'Main' })
    .getByRole('button', { name: 'New project' })
    .click()
  const dialog = mainWindow.getByRole('dialog', { name: 'New project' })
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Kitchen')
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toBeHidden()
  await mainWindow.getByRole('button', { name: 'Actions for Kitchen' }).click()
  await mainWindow.getByRole('menuitem', { name: 'Project settings' }).click()
  await mainWindow.getByRole('button', { name: 'Sidebar' }).click()
  await expect.poll(settingsOnDisk).toMatchObject({
    lastRoute: expect.stringMatching(/^chat\/project\/[^/]+$/),
    theme: 'dark',
    sidebarOpen: false
  })

  await app.close()
  await launch()

  // Dark before the page paints: no white flash on the way in.
  const background = await app.evaluate(({ BaseWindow }) =>
    BaseWindow.getAllWindows()[0].getBackgroundColor()
  )
  expect(background.toUpperCase()).toBe('#111113')
  // Not the page's heading: without a chat model the welcome page stands there. The sidebar is closed.
  await expect(
    mainWindow
      .getByRole('navigation', { name: 'Chats', includeHidden: true })
      .getByTitle('Kitchen', { exact: true })
  ).toHaveAttribute('aria-current', 'page')
  await expect.poll(isDark).toBe(true)
  await expect(mainWindow.locator('#sidebar')).toHaveAttribute('data-state', 'closed')
})
