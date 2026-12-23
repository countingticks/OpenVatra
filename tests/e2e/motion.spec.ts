import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { appArgs, createUserDataDir, removeUserDataDir } from './testProfile'

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string

async function chooseMotion(name: 'System' | 'On' | 'Off'): Promise<void> {
  await mainWindow.getByRole('combobox', { name: 'Animations' }).click()
  await mainWindow.getByRole('option', { name, exact: true }).click()
  // The list is closed before the next key press, so an Escape reaches the dialog, not the list.
  await expect(mainWindow.getByRole('listbox')).toHaveCount(0)
}

test.beforeAll(async () => {
  userDataDir = await createUserDataDir()
  app = await electron.launch({ args: appArgs(userDataDir) })
  mainWindow = await app.firstWindow()
  await mainWindow.getByRole('navigation', { name: 'Main' }).waitFor()
})

test.afterAll(async () => {
  await app.close()
  await removeUserDataDir(userDataDir)
})

/**
 * Presses Ctrl+B and returns how much of the sidebar shows 60 ms later, into the 200 ms slide: mid-way if it
 * animates, already final if not. (One frame is too early: a transition's first frame only records its start.)
 */
const shownSoonAfterToggle = (): Promise<number> =>
  mainWindow.evaluate(
    () =>
      new Promise<number>((resolve) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }))
        setTimeout(() => {
          const column = document.getElementById('sidebar')?.firstElementChild
          resolve(column ? Math.max(0, column.getBoundingClientRect().right) : -1)
        }, 60)
      })
  )

test('Animations Off: the sidebar closes and opens at once, without sliding', async () => {
  await mainWindow.keyboard.press('Control+,')
  const settings = mainWindow.getByRole('dialog', { name: 'Settings' })
  await chooseMotion('Off')
  await expect(mainWindow.locator('html')).toHaveAttribute('data-motion', 'reduce')
  await mainWindow.keyboard.press('Escape')
  await expect(settings).toBeHidden()

  expect(await shownSoonAfterToggle()).toBe(0)
  expect(await shownSoonAfterToggle()).toBe(224)
})

test('Animations On: the sidebar slides (60 ms in, it is still on its way)', async () => {
  await mainWindow.keyboard.press('Control+,')
  const settings = mainWindow.getByRole('dialog', { name: 'Settings' })
  await chooseMotion('On')
  await expect(mainWindow.locator('html')).toHaveAttribute('data-motion', 'full')
  await mainWindow.keyboard.press('Escape')
  await expect(settings).toBeHidden()

  const shown = await shownSoonAfterToggle()
  expect(shown).toBeGreaterThan(0)
  expect(shown).toBeLessThan(224)
})

test('System with Windows asking for less motion: Settings opens without animating', async () => {
  await mainWindow.keyboard.press('Control+,')
  const settings = mainWindow.getByRole('dialog', { name: 'Settings' })
  await chooseMotion('System')
  await mainWindow.keyboard.press('Escape')
  await expect(settings).toBeHidden()

  // Playwright pins prefers-reduced-motion to no-preference, so the test sets what Windows would.
  await mainWindow.emulateMedia({ reducedMotion: 'reduce' })
  await expect(mainWindow.locator('html')).toHaveAttribute('data-motion', 'reduce')

  // Reduced motion keeps every animation at 0.01 ms (so end events still fire), so the test reads each one's
  // duration: whether one is still "running" a frame later depends on how fast the runner paints.
  const visible = await mainWindow.evaluate(async () => {
    const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true }))
    let dialog = document.querySelector('[role="dialog"]')
    while (!dialog) {
      await frame()
      dialog = document.querySelector('[role="dialog"]')
    }
    await frame()
    return dialog
      .getAnimations({ subtree: true })
      .filter((a) => Number(a.effect?.getComputedTiming().duration ?? 0) > 1).length
  })
  expect(visible).toBe(0)

  // The closing animation's end event still fires, so the dialog unmounts.
  await mainWindow.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await mainWindow.emulateMedia({ reducedMotion: null })
})
