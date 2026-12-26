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
import type { Api } from '../../src/shared/ipc'
import { windowMinSize } from '../../src/shared/settings'
import { ggufHeader } from './ggufHeader'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

const run = promisify(execFile)

// These callbacks run inside the app's page, where the preload put the API on `window`.
type WithApi = typeof globalThis & { api: Api }
type Box = { x: number; y: number; width: number; height: number }

const longName = 'Regulatory compliance review for the new cooperative housing development, step 2'
const sidebarWidth = 224
/** What a row keeps free at its end for its … button. */
const actionsWidth = 32

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string

async function launch(): Promise<void> {
  app = await electron.launch({
    args: appArgs(userDataDir),
    env: { ...process.env, FAKE_SERVER_TOKEN_DELAY: '1ms' }
  })
  mainWindow = await app.firstWindow()
}

async function coreReady(): Promise<void> {
  await expect
    .poll(() => mainWindow.evaluate(async () => (await (window as WithApi).api.core.getState()).status), {
      timeout: 20_000
    })
    .toBe('ready')
}

/** One request to core from the app's page, with the token it has; its JSON answer. */
async function core<T>(method: string, path: string, body?: object): Promise<T> {
  const answer = await mainWindow.evaluate(
    async ([method, path, body]) => {
      const state = await (window as WithApi).api.core.getState()
      if (state.status !== 'ready') throw new Error('core is not ready')
      const { baseUrl, token } = state.connection
      const response = await fetch(baseUrl + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body === null ? {} : { body })
      })
      if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}`)
      return response.json() as Promise<unknown>
    },
    [method, path, body === undefined ? null : JSON.stringify(body)] as const
  )
  return answer as T
}

const projects = (): Locator => mainWindow.getByRole('region', { name: 'Projects' })
const chats = (): Locator => mainWindow.locator('#sidebar').getByRole('list', { name: 'Chats' })
const projectRow = (name: string): Locator => projects().getByRole('button', { name, exact: true })
const chevron = (name: string): Locator => projects().getByRole('button', { name: `Chats of ${name}` })
const box = (target: Locator): Promise<Box> => target.boundingBox() as Promise<Box>
/** The box of a row's name: the innermost element with the text. */
const nameBox = (row: Locator, name: string): Promise<Box> => box(row.getByText(name, { exact: true }))
const right = ({ x, width }: Box): number => x + width
const middle = ({ y, height }: Box): number => y + height / 2

async function settled(): Promise<void> {
  await mainWindow.evaluate(async () => {
    const moving = document.getElementById('root')?.getAnimations({ subtree: true }) ?? []
    await Promise.allSettled(moving.map((animation) => animation.finished))
  })
}

async function newProject(name: string): Promise<void> {
  await projects().getByRole('button', { name: 'New project' }).click()
  const dialog = mainWindow.getByRole('dialog', { name: 'New project' })
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name)
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(mainWindow.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await expect(projectRow(name)).toHaveAttribute('aria-current', 'page')
}

/** Sends a message in a new chat, waits for its answer and gives the chat this title; its id. */
async function newChat(title: string): Promise<string> {
  const before = new Set(
    (await core<{ chats: { id: string }[] }>('GET', '/api/chats')).chats.map(({ id }) => id)
  )
  await mainWindow.getByRole('button', { name: 'New chat' }).first().click()
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  await message.fill(title)
  await message.press('Enter')
  type Item = { id: string; activeRun?: object | null }
  let made: Item | undefined
  await expect
    .poll(
      async () => {
        const list = await core<{ chats: Item[] }>('GET', '/api/chats')
        made = list.chats.find(({ id }) => !before.has(id))
        return made !== undefined && !made.activeRun
      },
      { timeout: 20_000 }
    )
    .toBe(true)
  await core('PATCH', `/api/chats/${made!.id}`, { title })
  return made!.id
}

async function resize(size: { width: number; height: number }): Promise<void> {
  await app.evaluate(
    ({ BaseWindow }, wanted) => BaseWindow.getAllWindows()[0].setSize(wanted.width, wanted.height),
    size
  )
  await expect.poll(() => mainWindow.evaluate(() => innerWidth)).toBeLessThanOrEqual(size.width)
  await expect.poll(() => mainWindow.evaluate(() => innerWidth)).toBeGreaterThan(size.width - 40)
  await settled()
}

test.beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'openvatra-e2e-projects-'))
  const fakeServer = join(workDir, 'fake-server.exe')
  await run('go', ['build', '-C', 'core', '-o', fakeServer, './testdata/fake-server'])
  const modelsDir = join(workDir, 'models')
  await mkdir(modelsDir)
  await writeFile(join(modelsDir, 'tiny.gguf'), ggufHeader('llama'))
  userDataDir = await createUserDataDir()
  await launch()
  await seedCoreModels(userDataDir, { llamaServerPath: fakeServer, modelsDir })
  await coreReady()
})

test.afterAll(async () => {
  await app.close().catch(() => undefined)
  await removeUserDataDir(userDataDir)
  await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

test('a chat in a project is under it after a restart, and the fold is kept', async () => {
  test.slow()
  expect(longName).toHaveLength(80)
  await newProject('Taxes 2026')
  await newProject(longName)

  const inProject = await newChat('Standard deduction')
  await newChat('Trip to Lisbon')
  const { projects: made } = await core<{ projects: { id: string; name: string }[] }>('GET', '/api/projects')
  await core('PATCH', `/api/chats/${inProject}`, {
    projectId: made.find(({ name }) => name === 'Taxes 2026')!.id
  })

  // The window hears of it from core; the project starts folded.
  await expect(chevron('Taxes 2026')).toHaveAttribute('aria-expanded', 'false')
  await expect(projects().getByTitle('Standard deduction')).toHaveCount(0)
  await expect(chats().getByTitle('Standard deduction')).toHaveCount(0)
  await expect(chats().getByTitle('Trip to Lisbon')).toBeVisible()
  await chevron('Taxes 2026').click()
  await expect(projects().getByTitle('Standard deduction')).toBeVisible()

  await app.close()
  await launch()
  await coreReady()

  await expect(chevron('Taxes 2026')).toHaveAttribute('aria-expanded', 'true')
  await expect(projects().getByTitle('Standard deduction')).toBeVisible()
  await expect(projects().getByRole('button', { name: /^Chats of Regulatory/ })).toHaveCount(0)

  await projectRow('Taxes 2026').click()
  const page = mainWindow.getByRole('main').getByRole('region', { name: 'Chats' })
  await expect(page.getByTitle('Standard deduction')).toBeVisible()
})

for (const size of [{ width: 1200, height: 800 }, windowMinSize]) {
  test(`the sidebar and the page fit a window of ${size.width} × ${size.height}`, async () => {
    await resize(size)
    await projectRow(longName).click()
    const heading = mainWindow.getByRole('heading', { level: 1, name: longName })
    await expect(heading).toBeVisible()

    const project = await nameBox(projectRow('Taxes 2026'), 'Taxes 2026')
    const nested = await nameBox(projects().getByTitle('Standard deduction'), 'Standard deduction')
    const other = await nameBox(chats().getByTitle('Trip to Lisbon'), 'Trip to Lisbon')
    expect(project.x).toBe(other.x)
    expect(nested.x).toBe(project.x + 12)
    const [mark, row] = [await box(chevron('Taxes 2026')), await box(projectRow('Taxes 2026'))]
    expect(Math.abs(middle(mark) - middle(row))).toBeLessThanOrEqual(1)

    for (const target of [projectRow('Taxes 2026'), projectRow(longName)]) {
      expect(right(await box(target))).toBeLessThanOrEqual(sidebarWidth)
    }
    const [longRow, long] = [await box(projectRow(longName)), await nameBox(projectRow(longName), longName)]
    expect(right(long)).toBeLessThanOrEqual(right(longRow) - actionsWidth)

    // Its name ends before the title bar's buttons, and the page doesn't scroll sideways.
    const buttons = mainWindow.getByRole('button', { name: 'Side panel', exact: true })
    const scroller = mainWindow.getByRole('main').locator('[data-scroller]')
    const fits = async (): Promise<void> => {
      await settled()
      expect(right(await box(heading))).toBeLessThanOrEqual((await box(buttons)).x)
      expect(await scroller.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
    }
    await fits()
    await mainWindow.keyboard.press('Control+b')
    await expect(mainWindow.locator('#sidebar')).toHaveAttribute('data-state', 'closed')
    await fits()
    await mainWindow.keyboard.press('Control+b')
    await expect(mainWindow.locator('#sidebar')).toHaveAttribute('data-state', 'open')
    await settled()
  })
}

test('five folded projects leave Chats on screen in the smallest window', async () => {
  for (const name of ['Kitchen', 'Garden', 'Thesis']) await core('POST', '/api/projects', { name })
  for (const name of ['Kitchen', 'Garden', 'Thesis', 'Taxes 2026', longName]) {
    await expect(projectRow(name)).toBeVisible()
  }
  await chevron('Taxes 2026').click()
  await expect(chevron('Taxes 2026')).toHaveAttribute('aria-expanded', 'false')

  const heading = await box(mainWindow.getByRole('heading', { level: 2, name: 'Chats' }))
  const list = await box(mainWindow.locator('#sidebar .overflow-y-auto'))

  expect(await mainWindow.evaluate(() => innerHeight)).toBeLessThanOrEqual(windowMinSize.height)
  expect(heading.y).toBeGreaterThanOrEqual(list.y)
  expect(heading.y + heading.height).toBeLessThanOrEqual(list.y + list.height)
})
