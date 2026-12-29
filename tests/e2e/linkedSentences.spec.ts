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

const copied =
  'The lighthouse keeper recorded every passing vessel in a leather notebook, and the harbour master read the notebook aloud each winter evening.'
const other = 'Bananas ripen faster beside apples because ethylene gas speeds softening.'
const file = [
  ...Array.from({ length: 300 }, (_, i) => `Page ${i + 1} of the album is empty.`),
  'Granite blocks for the foundation arrived by barge from the northern quarry.',
  copied,
  'Visitors climb the spiral staircase during summer weekends.'
].join('\n\n')

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string

type Box = { x: number; y: number; width: number; height: number }
type PageWithApi = { api: { core: { getState(): Promise<{ status: string }> } } }

test.beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'openvatra-e2e-links-'))
  const fakeServer = join(workDir, 'fake-server.exe')
  await run('go', ['build', '-C', 'core', '-o', fakeServer, './testdata/fake-server'])
  const modelsDir = join(workDir, 'models')
  await mkdir(modelsDir)
  await writeFile(join(modelsDir, 'tiny.gguf'), ggufHeader('llama'))
  const replyFile = join(workDir, 'reply.md')
  await writeFile(replyFile, `${copied} ${other}\n`)

  userDataDir = await createUserDataDir()
  app = await electron.launch({
    args: appArgs(userDataDir),
    env: { ...process.env, FAKE_SERVER_REPLY_FILE: replyFile, FAKE_SERVER_TOKEN_DELAY: '1ms' }
  })
  mainWindow = await app.firstWindow()
  await seedCoreModels(userDataDir, { llamaServerPath: fakeServer, modelsDir })
  await expect
    .poll(
      () =>
        mainWindow.evaluate(
          async () => (await (window as unknown as PageWithApi).api.core.getState()).status
        ),
      { timeout: 20_000 }
    )
    .toBe('ready')
})

test.afterAll(async () => {
  await app.close().catch(() => undefined)
  await removeUserDataDir(userDataDir)
  await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

test('a sentence copied from a file is linked, and its pill opens the file at it', async () => {
  // The focus is emulated: taking the real one would take it from the developer.
  const cdp = await mainWindow.context().newCDPSession(mainWindow)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  const pill = conversation.locator('[aria-description="Closest passage: tower.txt"]')
  const linked = conversation.locator('[data-linked]')

  await mainWindow
    .locator('input[type="file"]')
    .setInputFiles({ name: 'tower.txt', mimeType: 'text/plain', buffer: Buffer.from(file) })
  await expect(mainWindow.getByRole('list', { name: 'Attached files' }).getByText('tower.txt')).toBeVisible()
  await expect(mainWindow.getByRole('status', { name: 'Uploading tower.txt' })).toHaveCount(0, {
    timeout: 20_000
  })
  await message.fill('Who kept the notebook?')
  await message.press('Enter')

  await expect(pill).toHaveAccessibleName('tower', { timeout: 20_000 })
  await expect(linked).toHaveText(copied)
  await expect(conversation.locator('[aria-description^="Closest passage"]')).toHaveCount(1)
  await expect(conversation.getByText(other)).toBeVisible()

  // By keyboard, so its pop-up shows; it lies 4px under the pill, their left edges level.
  await conversation.getByRole('button', { name: 'Rewind message' }).focus()
  await mainWindow.keyboard.press('Tab')
  await expect(pill).toBeFocused()
  const popUp = mainWindow.getByRole('button', { name: /tower\.txt$/ }).and(mainWindow.locator('[data-open]'))
  await expect(popUp).toBeVisible()
  await expect
    .poll(async () => {
      const [under, box] = [await pill.boundingBox(), await popUp.boundingBox()]
      // A pixel of room: places are rounded to the screen's pixels.
      return (
        under && box && Math.abs(box.x - under.x) <= 1 && Math.abs(box.y - under.y - under.height - 4) <= 1
      )
    })
    .toBe(true)
  await mainWindow.keyboard.press('Escape')
  await expect(popUp).toHaveCount(0)
  await expect(pill).toBeFocused()

  await mainWindow.keyboard.press('Space')
  const opened = mainWindow.getByRole('region', { name: 'Side panel' })
  await expect(opened.getByRole('tab', { name: 'tower.txt', selected: true })).toBeVisible()
  await mainWindow.keyboard.press('Escape')
  await expect(opened).toHaveCount(0)
  await expect(pill).toBeFocused()
  await expect(popUp).toHaveCount(0)

  await mainWindow.keyboard.press('Enter')
  const panel = mainWindow.getByRole('region', { name: 'Side panel' })
  await expect(panel.getByRole('tab', { name: 'tower.txt', selected: true })).toBeVisible()
  await expect(panel.locator('[data-place]').filter({ hasText: copied })).toBeVisible()
  // The passage is deep in the file, and a third of the way down the view, also once what is out of view is skipped.
  await expect(panel.locator('[data-drawn]')).toBeVisible()
  const third = await panel
    .locator('[data-place]')
    .first()
    .evaluate((place) => {
      const view = place.closest('[role="tabpanel"]')!.getBoundingClientRect()
      return (place.getBoundingClientRect().top - view.top) / view.height
    })
  expect(third).toBeGreaterThan(0.25)
  expect(third).toBeLessThan(0.4)
  await expect(popUp).toHaveCount(0)
  await mainWindow.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(pill).toBeFocused()

  // Expanded it covers the row and its button stays where it is; shrunk, all is as before.
  const box = (target: Locator): Promise<Box> => target.boundingBox() as Promise<Box>
  const toggle = mainWindow.getByRole('button', { name: 'Side panel', exact: true })
  const sheet = panel.locator('> div')
  await mainWindow.keyboard.press('Enter')
  await expect(panel).toBeVisible()
  const [column, half, expand] = [
    await box(panel),
    await box(sheet),
    await box(mainWindow.getByRole('button', { name: 'Expand side panel' }))
  ]
  expect(half).toEqual(column)
  expect(expand.x + expand.width).toBeLessThanOrEqual((await box(toggle)).x)
  await mainWindow.getByRole('button', { name: 'Expand side panel' }).click()
  const shrink = mainWindow.getByRole('button', { name: 'Shrink side panel' })
  expect(await box(shrink)).toEqual(expand)
  const full = await box(sheet)
  expect(full.x).toBe((await box(mainWindow.locator('main'))).x)
  expect(full.x + full.width).toBe(half.x + half.width)
  await shrink.click()
  expect(await box(sheet)).toEqual(half)
  expect(await box(panel)).toEqual(column)

  type Places = { edge: number; end: number; contentEnd: number; right: number; width: number; box: number }
  /**
   * Clicks a title bar button; where the panel's and its content's sides, the chat's right side and width, and the
   * left of the message box are, in the first frame and 300 ms later.
   */
  const placesAfter = (name: string): Promise<{ first: Places; later: Places }> =>
    mainWindow.evaluate(async (label) => {
      const [main, sheet] = [document.querySelector('main')!, document.querySelector('#side-panel > div')!]
      const input = main.querySelector('[role="textbox"], textarea')!
      const read = (): Places => {
        const [chat, panel] = [main.getBoundingClientRect(), sheet.getBoundingClientRect()]
        return {
          edge: panel.left,
          end: panel.right,
          contentEnd: sheet.querySelector('[role="tabpanel"]')!.getBoundingClientRect().right,
          right: chat.right,
          width: chat.width,
          box: input.getBoundingClientRect().left
        }
      }
      document.querySelector<HTMLElement>(`button[aria-label="${label}"]`)?.click()
      await new Promise(requestAnimationFrame)
      const first = read()
      await new Promise((resolve) => setTimeout(resolve, 300))
      return { first, later: read() }
    }, name)
  /** The sidebar goes and comes: the chat and the panel are side by side in their new places at once. */
  const toggleSidebar = async (): Promise<void> => {
    for (let times = 0; times < 2; times++) {
      const before = await box(mainWindow.locator('main'))
      const { first, later } = await placesAfter('Sidebar')
      expect(first).toEqual(later)
      expect(first.width).not.toBe(before.width)
      expect(first.edge).toBe(first.right)
      expect(Math.abs(first.contentEnd - first.end)).toBeLessThanOrEqual(1)
    }
    expect(await box(sheet)).toEqual(half)
  }

  await toggleSidebar()
  await panel.getByRole('button', { name: 'New tab', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'In this chat' })).toBeVisible()
  await toggleSidebar()
  await panel.getByRole('tab', { name: 'New tab' }).press('Delete')

  // Closed at once: clear, and the mouse reaches the chat through it. The chat has all the room.
  const passage = panel.locator('[data-place]').first()
  await expect(passage).toBeVisible()
  const { y: passageTop } = await box(passage)
  const closing = await placesAfter('Side panel')
  expect(closing.first).toEqual(closing.later)
  const windowWidth = await mainWindow.evaluate(() => innerWidth)
  expect(closing.first.right).toBe(windowWidth)
  await expect(mainWindow.locator('#side-panel > div')).toHaveCSS('opacity', '0')
  expect(
    await mainWindow.evaluate(
      ([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('main')),
      [half.x + half.width / 2, half.y + half.height / 2]
    )
  ).toBe(true)
  await expect(pill).toBeFocused()

  // Opened again, the file is drawn where it was in the first frame.
  const reopened = await mainWindow.evaluate(async () => {
    document.querySelector<HTMLElement>('button[aria-label="Side panel"]')?.click()
    await new Promise(requestAnimationFrame)
    // What the frame showed is known once it is painted: before that, the browser still says what it was before.
    await new Promise<void>((resolve) => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => resolve()
      port2.postMessage(null)
    })
    const place = document.querySelector('#side-panel [data-place]')!
    return {
      top: place.getBoundingClientRect().top,
      drawn: place.checkVisibility({ contentVisibilityAuto: true })
    }
  })
  expect(Math.abs(reopened.top - passageTop)).toBeLessThanOrEqual(1)
  expect(reopened.drawn).toBe(true)
  await toggle.click()
  await expect(panel).toHaveCount(0)
  await pill.focus()

  // Over the whole of a narrow window, its tabs start right of the title bar's buttons.
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(900, 700))
  await mainWindow.keyboard.press('Enter')
  await mainWindow.getByRole('button', { name: 'Expand side panel' }).click()
  await expect.poll(async () => (await box(mainWindow.locator('main'))).x).toBe(0)
  const forward = await mainWindow.getByRole('button', { name: 'Forward', exact: true }).first().boundingBox()
  const tab = await panel.getByRole('tab', { name: 'tower.txt' }).boundingBox()
  expect(tab!.x).toBeGreaterThan(forward!.x + forward!.width)
  await mainWindow.getByRole('button', { name: 'Side panel', exact: true }).click()
  await expect(panel).toHaveCount(0)

  // The title the model gave it.
  const title = (await mainWindow.getByRole('heading', { level: 1 }).textContent()) ?? ''
  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await expect(pill).toHaveCount(0)
  await mainWindow.getByRole('list', { name: 'Chats' }).getByTitle(title, { exact: true }).click()
  await expect(linked).toHaveText(copied)
  await expect(pill).toBeVisible()
})

test("dragging the side panel's edge leaves the focus in the message box", async () => {
  // Wide enough for the panel to be resized. Only a real mouse press moves the focus: jsdom's doesn't.
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(1200, 700))
  await mainWindow.getByRole('button', { name: 'Side panel', exact: true }).click()
  const edge = mainWindow.getByRole('separator', { name: 'Resize side panel' })
  const width = async (): Promise<number> => Number(await edge.getAttribute('aria-valuenow'))
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  await message.click()
  await expect(edge).toBeVisible()
  const before = await width()
  const { x, y, height } = (await edge.boundingBox())!

  await mainWindow.mouse.move(x + 2, y + height / 2)
  await mainWindow.mouse.down()
  await mainWindow.mouse.move(x + 22, y + height / 2, { steps: 4 })
  await mainWindow.mouse.up()

  expect(await width()).toBe(before - 20)
  await expect(message).toBeFocused()
})

test("a key pressed with the focus in the side panel doesn't hide the line beside it", async () => {
  const panel = mainWindow.getByRole('region', { name: 'Side panel' })
  const { x, y, height } = (await panel.boundingBox())!
  const line = (): Promise<Buffer> =>
    mainWindow.screenshot({ clip: { x: x - 2, y: y + height / 2, width: 5, height: 1 } })
  // Off the panel's edge, which has a highlight of its own.
  await mainWindow.getByRole('textbox', { name: 'Message' }).click()
  const before = await line()

  await panel.getByRole('tabpanel').focus()
  await mainWindow.keyboard.press('Shift')

  expect(await panel.getByRole('tabpanel').evaluate((content) => content.matches(':focus-visible'))).toBe(
    true
  )
  expect((await line()).equals(before)).toBe(true)
})
