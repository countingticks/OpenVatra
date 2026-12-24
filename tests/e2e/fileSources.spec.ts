import { execFile } from 'child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'fs/promises'
import { createServer } from 'http'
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
import { ggufHeader } from './ggufHeader'
import { hostilePdf, minimalPdf } from './pdfFixture'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

const run = promisify(execFile)

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string

test.beforeAll(async () => {
  // Core stores the real path, and the temporary folder may be given in its short form (RUNNER~1).
  workDir = await realpath(await mkdtemp(join(tmpdir(), 'openvatra-e2e-sources-')))
  const fakeServer = join(workDir, 'fake-server.exe')
  await run('go', ['build', '-C', 'core', '-o', fakeServer, './testdata/fake-server'])
  const modelsDir = join(workDir, 'models')
  await mkdir(modelsDir)
  await writeFile(join(modelsDir, 'tiny.gguf'), ggufHeader('llama'))

  userDataDir = await createUserDataDir()
  app = await electron.launch({ args: appArgs(userDataDir) })
  mainWindow = await app.firstWindow()
  await seedCoreModels(userDataDir, { llamaServerPath: fakeServer, modelsDir })
  await expect
    .poll(() => mainWindow.evaluate(async () => (await window.api.core.getState()).status), {
      timeout: 20_000
    })
    .toBe('ready')
})

test.afterAll(async () => {
  await app.close().catch(() => undefined)
  await removeUserDataDir(userDataDir)
  await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

type Picked = string | { name: string; mimeType: string; buffer: Buffer }

/** Attaches the file in the message box and returns the id core gave the upload. */
async function attach(picked: Picked): Promise<string> {
  const uploaded = mainWindow.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/api/attachments')
  )
  await mainWindow.locator('input[type="file"]').setInputFiles(picked)
  const response = await uploaded
  expect(response.status()).toBe(201)
  return ((await response.json()) as { id: string }).id
}

test("a file's place crosses to core and back", async () => {
  const connection = await mainWindow.evaluate(async () => {
    const state = await window.api.core.getState()
    if (state.status !== 'ready') throw new Error('core is not ready')
    return state.connection
  })
  /** Asks core with the window's own `ui` token. */
  const ask = (path: string, init: { method?: string; body?: string } = {}): Promise<Response> =>
    fetch(`${connection.baseUrl}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }
    })
  const source = async (id: string): Promise<unknown> => (await ask(`/api/sources/${id}`)).json()

  const pdf = minimalPdf(['first page of the paper itself', 'second page of the paper itself'])
  const pdfPath = join(workDir, 'paper.pdf')
  await writeFile(pdfPath, pdf)
  const pdfId = await attach(pdfPath)

  await test.step('an attached PDF is found where it is, and its bytes are read from there', async () => {
    await expect
      .poll(() => source(pdfId), { timeout: 20_000 })
      .toEqual({ id: pdfId, name: 'paper.pdf', path: pdfPath, state: 'ok' })
    const content = await ask(`/api/sources/${pdfId}/content`)
    expect(content.status).toBe(200)
    expect(Buffer.from(await content.arrayBuffer()).equals(pdf)).toBe(true)
  })

  await test.step("the window's token can't name a path", async () => {
    const refused = await ask(`/api/sources/${pdfId}`, {
      method: 'PUT',
      body: JSON.stringify({ path: pdfPath, sha256: 'a'.repeat(64) })
    })
    expect(refused.status).toBe(403)
  })

  await test.step('a file without a path stays moved, and a script is never opened', async () => {
    const madeId = await attach({
      name: 'made.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('made here')
    })
    const scriptPath = join(workDir, 'script.py')
    await writeFile(scriptPath, 'print("hello")\n')
    const scriptId = await attach(scriptPath)
    await expect
      .poll(() => source(scriptId), { timeout: 20_000 })
      .toEqual({ id: scriptId, name: 'script.py', path: scriptPath, state: 'ok' })

    // Checked once a file attached after it is linked: by then this one would be too.
    expect(await source(madeId)).toEqual({ id: madeId, name: 'made.txt', path: '', state: 'moved' })

    const refusal = await mainWindow.evaluate(
      (id) =>
        window.api.files.openInOwnApp(id).then(
          () => 'opened',
          (error: Error) => error.message
        ),
      scriptId
    )
    expect(refusal).toContain("This file can't be opened from here.")
  })

  await test.step('a file overwritten on disk is no longer read', async () => {
    await writeFile(pdfPath, minimalPdf(['another paper was saved over it']))
    expect((await ask(`/api/sources/${pdfId}/content`)).status).toBe(409)
  })
})

type Recorder = typeof globalThis & { opened: string[] }

test('a PDF opens as its pages, or as its text once it changed, and a hostile one does nothing else', async () => {
  const logged: string[] = []
  mainWindow.on('console', (message) => logged.push(message.text()))
  const panel = mainWindow.getByRole('region', { name: 'Side panel' })
  const manualPath = join(workDir, 'manual.pdf')

  await test.step('an attached PDF opens from its chip as its pages', async () => {
    await writeFile(manualPath, minimalPdf(['how to light the stove safely', 'how to clean the stove well']))
    await attach(manualPath)
    await expect(mainWindow.getByRole('status', { name: 'Uploading manual.pdf' })).toHaveCount(0)
    const message = mainWindow.getByRole('textbox', { name: 'Message' })
    await message.fill('How is it lit?')
    await message.press('Enter')
    await mainWindow
      .getByRole('log', { name: 'Conversation' })
      .getByRole('button', { name: 'Preview manual.pdf' })
      .click()

    const page = panel.getByRole('group', { name: 'Page 1 of 2' })
    await expect(page.locator('canvas')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('how to light the stove safely')).toBeVisible()
    await expect.poll(() => isWritten(page.locator('canvas'))).toBe(true)
  })

  await test.step('overwritten on disk, it shows the text the model read', async () => {
    await writeFile(manualPath, minimalPdf(['another manual was saved over it']))
    await panel.getByRole('button', { name: 'Reload' }).click()

    await expect(
      panel.getByText('The PDF was moved or changed. This is the text the model read.')
    ).toBeVisible()
    await expect(panel.getByText('how to clean the stove well')).toBeVisible()
    await expect(panel.locator('canvas')).toHaveCount(0)
  })

  await test.step('a hostile PDF is drawn, and nothing it asks for happens', async () => {
    const requests: string[] = []
    const server = createServer((request, response) => {
      requests.push(request.url ?? '')
      response.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const hostilePath = join(workDir, 'hostile.pdf')
    await writeFile(hostilePath, hostilePdf((server.address() as AddressInfo).port))
    await app.evaluate(({ dialog, shell }, path) => {
      const recorder = globalThis as Recorder
      recorder.opened = []
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
      dialog.showMessageBox = async () => {
        recorder.opened.push('a message box')
        return { response: 0, checkboxChecked: false }
      }
      shell.openExternal = async (url) => void recorder.opened.push(url)
      shell.openPath = async (opened) => {
        recorder.opened.push(opened)
        return ''
      }
    }, hostilePath)
    const alerts: string[] = []
    mainWindow.on('dialog', (alert) => {
      alerts.push(alert.message())
      void alert.dismiss()
    })
    const address = mainWindow.url()

    await panel.getByRole('button', { name: 'More' }).click()
    await mainWindow.getByRole('menuitem', { name: 'Open file…' }).click()
    const page = panel.getByRole('group', { name: 'Page 1 of 1' })
    await expect(page.locator('canvas')).toBeVisible({ timeout: 20_000 })
    await expect.poll(() => isWritten(page.locator('canvas'))).toBe(true)
    for (const link of ['a web link', 'a file link', 'a launch action']) await page.getByText(link).click()

    // Another round trip through main: what a click started would have come by then.
    await panel.getByRole('button', { name: 'Reload' }).click()
    await expect(page.getByText('a page that asks for more')).toBeVisible()
    expect(mainWindow.url()).toBe(address)
    expect(app.windows()).toHaveLength(1)
    expect(alerts).toEqual([])
    expect(await app.evaluate(() => (globalThis as Recorder).opened)).toEqual([])
    expect(requests).toEqual([])
    await new Promise((resolve) => server.close(resolve))
  })

  await test.step('a page that fits only when a scroll bar makes it narrower stays drawn', async () => {
    const failures: string[] = []
    mainWindow.on('pageerror', (error) => failures.push(error.message))
    const content = panel.getByRole('tabpanel')
    /** How much higher the view is than the page would be over its whole width. */
    const room = (): Promise<number> =>
      content.evaluate((element: HTMLElement) => {
        const width = Math.min(820, element.offsetWidth - 24)
        return element.clientHeight - (Math.round((width * 792) / 612) + 24)
      })
    // The wider the panel, the higher the page: the window must not get to its least height.
    await panel.getByRole('separator', { name: 'Resize side panel' }).focus()
    for (let i = 0; i < 6; i++) await mainWindow.keyboard.press('ArrowLeft')
    expect(failures).toEqual([])
    // A little too low for that page, and high enough for the one a scroll bar leaves room for.
    const extra = -6 - (await room())
    await app.evaluate(({ BaseWindow }, by) => {
      const [window] = BaseWindow.getAllWindows()
      const [width, height] = window.getContentSize()
      window.setContentSize(width, height + by)
    }, extra)

    await expect.poll(room).toBe(-6)
    const page = panel.getByRole('group', { name: 'Page 1 of 1' })
    await expect(page.getByText('a page that asks for more')).toBeVisible()
    await expect.poll(() => isWritten(page.locator('canvas'))).toBe(true)
    expect(failures).toEqual([])
  })

  // pdf.js falls back to a worker in the page when its own can't start.
  expect(logged.filter((line) => /fake worker|Content Security Policy/i.test(line))).toEqual([])
})

/** Whether the canvas has anything but white on it. */
const isWritten = (canvas: Locator): Promise<boolean> =>
  canvas.evaluate((element: HTMLCanvasElement) => {
    const { width, height } = element
    // Freed for a new drawing since it was found; reading it would throw.
    if (width === 0) return false
    const pixels = element.getContext('2d')?.getImageData(0, 0, width, height).data ?? []
    return pixels.some((value) => value < 128)
  })
