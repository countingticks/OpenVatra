// The smallest window at 200% leaves the app 400 x 280 px of its own. jsdom has no layout, so this asks the built app
// whether each control can still be hit. No screenshots: Playwright cuts them off under a zoom.
import { execFile } from 'child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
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
import { ggufHeader } from './ggufHeader'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

const run = promisify(execFile)

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string

test.beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'openvatra-e2e-zoomed-'))
  const fakeServer = join(workDir, 'fake-server.exe')
  await run('go', ['build', '-C', 'core', '-o', fakeServer, './testdata/fake-server'])
  const modelsDir = join(workDir, 'models')
  await mkdir(modelsDir)
  await writeFile(join(modelsDir, 'tiny.gguf'), ggufHeader('llama'))
  userDataDir = await createUserDataDir()
  await writeFile(
    join(userDataDir, 'settings.json'),
    JSON.stringify({ schemaVersion: 10, zoomFactor: 2, window: { x: 100, y: 60, width: 800, height: 560 } })
  )
  app = await electron.launch({
    args: appArgs(userDataDir),
    env: {
      ...process.env,
      OPENVATRA_E2E: '1',
      FAKE_SERVER_REPLY: 'A short answer with enough words to wrap onto a second line of a narrow window.'
    }
  })
  mainWindow = await app.firstWindow()
  await seedCoreModels(userDataDir, { llamaServerPath: fakeServer, modelsDir })
})

test.afterAll(async () => {
  await app.close().catch(() => undefined)
  await removeUserDataDir(userDataDir)
  await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

/**
 * The names of the controls in `root` that a pointer can't get to: scrolled into view, fewer than two of three points
 * across their middle hit them.
 */
function unreachable(root: Locator): Promise<string[]> {
  return root.evaluate((element) => {
    const controls = element.querySelectorAll<HTMLElement>(
      'button, a[href], input, textarea, select, [contenteditable="true"], [role="button"], [role="link"], ' +
        '[role="textbox"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], ' +
        '[role="tab"], [role="switch"]'
    )
    const names: string[] = []
    for (const control of controls) {
      if (control.matches(':disabled, [aria-disabled="true"]') || control.closest('[inert]')) continue
      if (!control.checkVisibility({ visibilityProperty: true })) continue
      const size = control.getBoundingClientRect()
      if (size.width < 2 || size.height < 2) continue
      // scrollIntoView scrolls more than the user can: what only clips, and sideways in an area that has a vertical
      // bar alone (data-scroller). Those are put back.
      const places: [Element, 'scrollLeft' | 'scrollTop', number][] = []
      for (let above = control.parentElement; above; above = above.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(above)
        const scrolls = /auto|scroll/.test(overflowX + overflowY)
        if (!scrolls || above.hasAttribute('data-scroller'))
          places.push([above, 'scrollLeft', above.scrollLeft])
        if (!scrolls) places.push([above, 'scrollTop', above.scrollTop])
      }
      control.scrollIntoView({ block: 'center' })
      for (const [above, side, value] of places) above[side] = value
      const { left, top, width, height } = control.getBoundingClientRect()
      const labels = Array.from((control as HTMLInputElement).labels ?? [])
      const hits = [0.2, 0.5, 0.8].filter((part) => {
        const hit = document.elementFromPoint(left + width * part, top + height / 2)
        return hit !== null && [control, ...labels].some((own) => own.contains(hit))
      })
      if (hits.length < 2) {
        names.push(
          control.getAttribute('aria-label') ||
            control.textContent ||
            control.getAttribute('title') ||
            control.outerHTML.slice(0, 80)
        )
      }
    }
    return names
  })
}

const page = (): Locator => mainWindow.locator('body')
const dialog = (name?: string): Locator => mainWindow.getByRole('dialog', { name })
const sidebar = (): Locator => mainWindow.locator('#sidebar')
const conversation = (): Locator => mainWindow.getByRole('log', { name: 'Conversation' })
const message = (): Locator => mainWindow.getByRole('textbox', { name: 'Message' })

test('at 200% in the smallest window every control can be reached', async () => {
  await expect(message()).toBeVisible({ timeout: 20_000 })
  expect(await mainWindow.evaluate(() => innerWidth)).toBe(400)
  expect(await unreachable(page())).toEqual([])

  await message().fill(Array.from({ length: 14 }, (_, i) => `line ${i + 1}`).join('\n'))
  expect(await unreachable(page())).toEqual([])

  await message().press('Enter')
  await expect(conversation().getByRole('button', { name: 'Copy answer' })).toHaveCount(1, {
    timeout: 20_000
  })
  expect(await unreachable(page())).toEqual([])

  await mainWindow.keyboard.press('Control+k')
  await expect(dialog().getByRole('option').first()).toBeVisible()
  expect(await unreachable(dialog())).toEqual([])
  await mainWindow.keyboard.press('Escape')
  await expect(dialog()).toHaveCount(0)

  await mainWindow.getByRole('button', { name: 'Side panel', exact: true }).click()
  await expect(mainWindow.getByRole('region', { name: 'Side panel' })).toBeVisible()
  expect(await unreachable(page())).toEqual([])

  // Asking for the sidebar closes the panel.
  await mainWindow.keyboard.press('Control+b')
  await expect(sidebar()).toHaveAttribute('data-state', 'open')
  expect(await unreachable(sidebar())).toEqual([])

  await sidebar().getByRole('button', { name: 'New project' }).click()
  await expect(dialog('New project')).toBeVisible()
  expect(await unreachable(dialog('New project'))).toEqual([])
  await mainWindow.keyboard.press('Escape')
  await expect(dialog()).toHaveCount(0)

  await mainWindow.keyboard.press('Control+,')
  const settings = dialog('Settings')
  for (const name of ['General', 'Models', 'Chat', 'Prompts']) {
    await settings.getByRole('button', { name, exact: true }).click()
    await expect(settings.getByRole('heading', { level: 2, name })).toBeVisible()
    expect(await unreachable(settings), name).toEqual([])
  }
  await mainWindow.keyboard.press('Escape')
  await expect(dialog()).toHaveCount(0)
})

test('a zoom that makes the sidebar yield keeps what is read in its place', async () => {
  const ratio = (): Promise<number> => mainWindow.evaluate(() => devicePixelRatio)
  const unzoomed = (await ratio()) / 2
  // Through the app's own contents: main never sees Playwright's keyboard.
  const zoom = async (keyCode: string, factor: number): Promise<void> => {
    await app.evaluate(
      ({ webContents }, keyCode) =>
        webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith('file:'))
          ?.sendInputEvent({ type: 'keyDown', keyCode, modifiers: ['control'] }),
      keyCode
    )
    await expect.poll(async () => (await ratio()) / unzoomed).toBeCloseTo(factor)
  }
  /** The paragraph at the top of the view and how far it starts from there. */
  const place = (): Promise<{ at: number; from: number }> =>
    mainWindow.evaluate(async () => {
      // Longer than the scrolling has to rest, and than the place is corrected.
      await new Promise((resolve) => setTimeout(resolve, 300))
      const log = document.querySelector('[role="log"]')!
      const view = log.getBoundingClientRect()
      const all = Array.from(log.querySelectorAll('[data-filler] p'), (p) => p.getBoundingClientRect())
      const at = all.findIndex(({ bottom }) => bottom > view.top + 1)
      return { at, from: (all[at]?.top ?? NaN) - view.top }
    })

  await zoom('0', 1)
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(1200, 700))
  await expect.poll(() => mainWindow.evaluate(() => innerWidth)).toBeGreaterThanOrEqual(1100)
  await expect(sidebar()).toHaveAttribute('data-state', 'open')

  await mainWindow.evaluate(async () => {
    const log = document.querySelector('[role="log"]')!
    const filler = document.createElement('div')
    filler.setAttribute('data-filler', '')
    for (let i = 0; i < 80; i++) {
      const text = document.createElement('p')
      text.textContent = `${i} ${'some words to wrap '.repeat(30)}`
      filler.append(text)
    }
    log.querySelector('[data-entry]')!.parentElement!.append(filler)
    // The view follows the end first: only then does the scroll below count as the reader's.
    await new Promise((resolve) => setTimeout(resolve, 200))
    log.scrollTop = log.scrollHeight
  })
  await place()
  await mainWindow.evaluate(() => {
    const view = document.querySelector('[role="log"]')!
    view.scrollTop += view.querySelectorAll('[data-filler] p')[40].getBoundingClientRect().top - 200
  })
  const before = await place()
  expect(before.at).toBeLessThanOrEqual(40)

  for (const factor of [1.1, 1.25, 1.5, 1.75, 2]) await zoom('=', factor)
  await expect(sidebar()).toHaveAttribute('data-state', 'closed')
  expect((await place()).at).toBe(before.at)

  await zoom('0', 1)
  await expect(sidebar()).toHaveAttribute('data-state', 'open')
  const after = await place()
  expect(after.at).toBe(before.at)
  expect(Math.abs(after.from - before.from)).toBeLessThanOrEqual(2)
})
