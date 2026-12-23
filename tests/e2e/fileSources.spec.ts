import { execFile } from 'child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ggufHeader } from './ggufHeader'
import { minimalPdf } from './pdfFixture'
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
