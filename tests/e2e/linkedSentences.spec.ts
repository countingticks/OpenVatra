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
  const settled = async (): Promise<void> => {
    // The sidebar may slide too.
    await mainWindow.evaluate(async () => {
      const moving = document.getElementById('root')?.getAnimations({ subtree: true }) ?? []
      // Not the ones on a scroll timeline (a cut text's fade): they never finish.
      const timed = moving.filter((animation) => animation.timeline === document.timeline)
      await Promise.allSettled(timed.map((animation) => animation.finished))
    })
  }
  const toggle = mainWindow.getByRole('button', { name: 'Side panel', exact: true })
  const sheet = panel.locator('> div')
  await mainWindow.keyboard.press('Enter')
  await expect(panel).toBeVisible()
  await settled()
  const [column, half, expand] = [
    await box(panel),
    await box(sheet),
    await box(mainWindow.getByRole('button', { name: 'Expand side panel' }))
  ]
  expect(half).toEqual(column)
  expect(expand.x + expand.width).toBeLessThanOrEqual((await box(toggle)).x)
  await mainWindow.getByRole('button', { name: 'Expand side panel' }).click()
  await settled()
  const shrink = mainWindow.getByRole('button', { name: 'Shrink side panel' })
  expect(await box(shrink)).toEqual(expand)
  const full = await box(sheet)
  expect(full.x).toBe((await box(mainWindow.locator('main'))).x)
  expect(full.x + full.width).toBe(half.x + half.width)
  await shrink.click()
  await settled()
  expect(await box(sheet)).toEqual(half)
  expect(await box(panel)).toEqual(column)

  /**
   * Clicks a title bar button; where the panel's and its content's sides, the chat's right side and width, and the
   * left of the message box are, per frame.
   */
  const watch = (
    name: string
  ): Promise<
    { edge: number; end: number; contentEnd: number; right: number; width: number; box: number }[]
  > =>
    mainWindow.evaluate(async (label) => {
      const [main, sheet] = [document.querySelector('main'), document.querySelector('#side-panel > div')]
      const input = main!.querySelector('[role="textbox"], textarea')!
      const seen: {
        edge: number
        end: number
        contentEnd: number
        right: number
        width: number
        box: number
      }[] = []
      document.querySelector<HTMLElement>(`button[aria-label="${label}"]`)?.click()
      for (const start = performance.now(); performance.now() - start < 400;) {
        // First: right after the click React hasn't drawn the change yet.
        await new Promise(requestAnimationFrame)
        const chat = main!.getBoundingClientRect()
        if (sheet!.isConnected) {
          seen.push({
            edge: sheet!.getBoundingClientRect().left,
            end: sheet!.getBoundingClientRect().right,
            contentEnd: sheet!.querySelector('[role="tabpanel"]')!.getBoundingClientRect().right,
            right: chat.right,
            width: chat.width,
            box: input.getBoundingClientRect().left
          })
        }
      }
      return seen
    }, name)
  /** It was seen on its way, not only at both ends. */
  const glides = (places: number[]): boolean => {
    const [low, high] = [Math.min(...places), Math.max(...places)]
    return places.some((place) => place > low + 1 && place < high - 1)
  }

  // The sidebar goes and comes: the chat resizes on the way, side by side with the panel.
  for (const seen of [await watch('Sidebar'), await watch('Sidebar')]) {
    expect(glides(seen.map(({ edge }) => edge))).toBe(true)
    expect(glides(seen.map(({ width }) => width))).toBe(true)
    for (const { edge, right } of seen) expect(edge).toBeCloseTo(right, 0)
  }
  await settled()
  expect(await box(sheet)).toEqual(half)

  // A new tab's list is centred in the panel: its room changes with the panel, not at once.
  await panel.getByRole('button', { name: 'New tab', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'In this chat' })).toBeVisible()
  for (const seen of [await watch('Sidebar'), await watch('Sidebar')]) {
    expect(glides(seen.map(({ edge }) => edge))).toBe(true)
    for (const { end, contentEnd } of seen) expect(Math.abs(contentEnd - end)).toBeLessThanOrEqual(1)
  }
  await panel.getByRole('tab', { name: 'New tab' }).press('Delete')
  await settled()

  // Closing, it slides out, and the chat goes along: at each frame both are as far on their way.
  const closing = await watch('Side panel')
  expect(glides(closing.map(({ edge }) => edge))).toBe(true)
  expect(glides(closing.map(({ box }) => box))).toBe(true)
  const [first, last] = [closing[0], closing[closing.length - 1]]
  const moving = closing.filter(({ edge }) => edge > first.edge && edge < last.edge)
  for (const { edge, box } of moving) {
    const way = (edge - first.edge) / (last.edge - first.edge)
    expect(Math.abs(first.box + way * (last.box - first.box) - box)).toBeLessThanOrEqual(1)
  }
  await expect(pill).toBeFocused()

  // Over the whole of a narrow window, its tabs start right of the title bar's buttons.
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].setSize(900, 700))
  await mainWindow.keyboard.press('Enter')
  await mainWindow.getByRole('button', { name: 'Expand side panel' }).click()
  await expect.poll(async () => (await box(mainWindow.locator('main'))).x).toBe(0)
  await settled()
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
  // Waits until the panel has slid in.
  await edge.hover()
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
