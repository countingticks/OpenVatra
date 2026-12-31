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
 * Presses Ctrl+B and returns the sidebar's width 60 ms later, into the 200 ms slide: mid-way if it
 * animates, already final if not. (One frame is too early: a transition's first frame only records its start.)
 */
const widthSoonAfterToggle = (): Promise<number> =>
  mainWindow.evaluate(
    () =>
      new Promise<number>((resolve) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }))
        setTimeout(() => resolve(document.getElementById('sidebar')?.getBoundingClientRect().width ?? -1), 60)
      })
  )

test('Animations Off: the sidebar closes and opens at once, without sliding', async () => {
  await mainWindow.keyboard.press('Control+,')
  const settings = mainWindow.getByRole('dialog', { name: 'Settings' })
  await chooseMotion('Off')
  await expect(mainWindow.locator('html')).toHaveAttribute('data-motion', 'reduce')
  await mainWindow.keyboard.press('Escape')
  await expect(settings).toBeHidden()

  expect(await widthSoonAfterToggle()).toBe(0)
  expect(await widthSoonAfterToggle()).toBe(224)
})

/** Presses Ctrl+B and returns the sidebar's width and where the page beside it starts, in the frame that follows. */
const firstFrame = (): Promise<{ width: number; left: number }> =>
  mainWindow.evaluate(
    () =>
      new Promise((resolve) => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }))
        requestAnimationFrame(() =>
          resolve({
            width: document.getElementById('sidebar')?.getBoundingClientRect().width ?? -1,
            left: document.querySelector('main')?.getBoundingClientRect().left ?? -1
          })
        )
      })
  )

test('Animations On: the sidebar is there and gone at once, the one on hover too', async () => {
  await mainWindow.keyboard.press('Control+,')
  const settings = mainWindow.getByRole('dialog', { name: 'Settings' })
  await chooseMotion('On')
  await expect(mainWindow.locator('html')).toHaveAttribute('data-motion', 'full')
  await mainWindow.keyboard.press('Escape')
  await expect(settings).toBeHidden()

  expect(await firstFrame()).toEqual({ width: 0, left: 0 })
  expect(await firstFrame()).toEqual({ width: 224, left: 224 })
  expect(await firstFrame()).toEqual({ width: 0, left: 0 })

  const recorded = await mainWindow.evaluateHandle(() => {
    const names: string[] = []
    const listener = (event: AnimationEvent): void => {
      // A cut text's fade follows its scroll, so it isn't motion.
      if (!(event.target as Element).closest('#sidebar') || event.animationName === 'fade-cut') return
      names.push(event.animationName)
    }
    document.addEventListener('animationstart', listener)
    return { names, stop: () => document.removeEventListener('animationstart', listener) }
  })
  await mainWindow.getByRole('button', { name: 'Sidebar' }).hover()
  await expect(mainWindow.locator('#sidebar')).toHaveAttribute('data-state', 'floating')
  // An animation says it started in the next frame.
  await mainWindow.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )
  expect(await recorded.evaluate(({ names }) => names)).toEqual([])

  // From the page's script: Playwright's click comes back too late to see the frame after it.
  const pinned = await mainWindow.evaluate(
    () =>
      new Promise((resolve) => {
        document.querySelector<HTMLElement>('button[aria-controls="sidebar"]')?.click()
        requestAnimationFrame(() => {
          const sidebar = document.getElementById('sidebar')
          const column = sidebar?.querySelector('.sidebar-column')
          resolve({
            state: sidebar?.dataset.state,
            width: sidebar?.getBoundingClientRect().width,
            transform: column && getComputedStyle(column).transform
          })
        })
      })
  )
  expect(pinned).toEqual({ state: 'open', width: 224, transform: 'none' })
  await recorded.evaluate(({ stop }) => stop())

  const { width, height } = await mainWindow.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  await mainWindow.mouse.move(width / 2, height / 2)
})

test('Animations On: menus and settings pages are there at once, a dialog only fades', async () => {
  await mainWindow.keyboard.press('Control+,')
  const settings = mainWindow.getByRole('dialog', { name: 'Settings' })
  await chooseMotion('On')
  await mainWindow.keyboard.press('Escape')
  await expect(settings).toBeHidden()

  // Events, not getAnimations() after a click: an animation of 100 ms can be over before Playwright looks.
  const recorded = await mainWindow.evaluateHandle(() => {
    const starts: { slot: string | null; transform: string }[] = []
    const listener = (event: AnimationEvent): void => {
      const target = event.target as Element
      // Popups and dialogs are portals beside #root. A tooltip under the pointer may fade, and a cut text's fade
      // follows the scroll, so it isn't motion.
      if (target.closest('#root, [data-hint], [data-slot="tooltip-content"]')) return
      if (event.animationName === 'fade-cut') return
      starts.push({ slot: target.getAttribute('data-slot'), transform: getComputedStyle(target).transform })
    }
    document.addEventListener('animationstart', listener)
    return { starts, stop: () => document.removeEventListener('animationstart', listener) }
  })

  await mainWindow.keyboard.press('Control+,')
  await expect
    .poll(() => recorded.evaluate(({ starts }) => starts.map(({ slot }) => slot).sort()))
    .toEqual(['dialog-content', 'dialog-overlay'])
  const transforms = await recorded.evaluate(({ starts }) => starts.map(({ transform }) => transform))
  for (const transform of transforms) expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(transform)
  await recorded.evaluate(({ starts }) => void starts.splice(0))

  const body = settings.getByRole('region', { name: 'Settings body' })
  for (const [button, heading] of [
    ['Models', 'Models'],
    ['Get more models', 'Get more models'],
    ['Back to Models', 'Models'],
    ['Prompts', 'Prompts'],
    ['New prompt', 'New prompt'],
    ['Back to Prompts', 'Prompts'],
    ['General', 'General']
  ]) {
    await settings.getByRole('button', { name: button, exact: true }).click()
    await expect(settings.getByRole('heading', { level: 2, name: heading, exact: true })).toBeVisible()
    // Nothing leaned on the clip around the section: the body has nothing to scroll sideways.
    expect(await body.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
  }
  await settings.getByRole('combobox', { name: 'Theme' }).click()
  await expect(mainWindow.getByRole('listbox')).toBeVisible()
  await mainWindow.keyboard.press('Escape')
  await expect(mainWindow.getByRole('listbox')).toHaveCount(0)
  expect(await recorded.evaluate(({ starts }) => starts)).toEqual([])

  await mainWindow.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await recorded.evaluate(({ stop }) => stop())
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
