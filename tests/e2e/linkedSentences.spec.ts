import { execFile } from 'child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ggufHeader } from './ggufHeader'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

const run = promisify(execFile)

const copied =
  'The lighthouse keeper recorded every passing vessel in a leather notebook, and the harbour master read the notebook aloud each winter evening.'
// What the question doesn't say already, by clause.
const parts = [
  'lighthouse keeper recorded every passing vessel in a leather notebook',
  'harbour master read the notebook aloud each winter evening'
]
const other = 'Bananas ripen faster beside apples because ethylene gas speeds softening.'
const file = [
  'Granite blocks for the foundation arrived by barge from the northern quarry.',
  copied,
  'Visitors climb the spiral staircase during summer weekends.'
].join('\n\n')

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string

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

test('a sentence copied from a file is linked, and Enter opens the file at it', async () => {
  // The focus is emulated: taking the real one would take it from the developer.
  const cdp = await mainWindow.context().newCDPSession(mainWindow)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  const linked = conversation.locator('[aria-description="Closest passage: tower.txt"]')
  const first = linked.first()

  await mainWindow
    .locator('input[type="file"]')
    .setInputFiles({ name: 'tower.txt', mimeType: 'text/plain', buffer: Buffer.from(file) })
  await expect(mainWindow.getByRole('list', { name: 'Attached files' }).getByText('tower.txt')).toBeVisible()
  await expect(mainWindow.getByRole('status', { name: 'Uploading tower.txt' })).toHaveCount(0, {
    timeout: 20_000
  })
  await message.fill('Who kept the notebook?')
  await message.press('Enter')

  await expect(linked).toHaveText(parts, { timeout: 20_000 })
  await expect(conversation.locator('[aria-description^="Closest passage"]')).toHaveCount(parts.length)
  await expect(conversation.getByText(other)).toBeVisible()

  // By keyboard, so its pop-up shows; it lies 3px under the stretch, level with its start.
  await mainWindow.keyboard.press('Shift')
  await first.focus()
  const popUp = mainWindow.getByRole('button', { name: /tower\.txt$/ }).and(mainWindow.locator('[data-open]'))
  await expect(popUp).toBeVisible()
  const under = await first.evaluate((el) => ({
    left: el.getClientRects()[0].left,
    bottom: el.getBoundingClientRect().bottom
  }))
  await expect
    .poll(async () => {
      const box = await popUp.boundingBox()
      // A pixel of room: places are rounded to the screen's pixels.
      return box && Math.abs(box.x - under.left) <= 1 && Math.abs(box.y - under.bottom - 3) <= 1
    })
    .toBe(true)

  await mainWindow.keyboard.press('Enter')
  const dialog = mainWindow.getByRole('dialog', { name: 'tower.txt' })
  await expect(dialog.locator('mark')).toContainText(copied)
  await expect(popUp).toHaveCount(0)
  await mainWindow.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(first).toBeFocused()

  // The title the model gave it.
  const title = (await mainWindow.getByRole('heading', { level: 1 }).textContent()) ?? ''
  await mainWindow.getByRole('button', { name: 'New chat' }).click()
  await expect(linked).toHaveCount(0)
  await mainWindow.getByRole('list', { name: 'Chats' }).getByTitle(title, { exact: true }).click()
  await expect(linked).toHaveText(parts)
})
