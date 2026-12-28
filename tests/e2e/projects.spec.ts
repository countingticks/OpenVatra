import { execFile } from 'child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises'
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
import { minimalPdf } from './pdfFixture'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

const run = promisify(execFile)

// These callbacks run inside the app's page, where the preload put the API on `window`.
type WithApi = typeof globalThis & { api: Api }
/** A project's file as core lists it. */
interface ProjectFile {
  id: string
  name: string
  kind: 'text'
  mime: string
  size: number
  tokens: number
  index?: { state: 'waiting' | 'indexing' | 'failed'; done?: number; total?: number }
}
type Box = { x: number; y: number; width: number; height: number }

const longName = 'Regulatory compliance review for the new cooperative housing development, step 2'
const sidebarWidth = 224
/** What a row keeps free at its end for its … button. */

const copied =
  'The lighthouse keeper recorded every passing vessel in a leather notebook, and the harbour master read the notebook aloud each winter evening.'
const other = 'Bananas ripen faster beside apples because ethylene gas speeds softening.'

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string

async function launch(): Promise<void> {
  app = await electron.launch({
    args: appArgs(userDataDir),
    env: {
      ...process.env,
      FAKE_SERVER_REPLY_FILE: join(workDir, 'reply.md'),
      FAKE_SERVER_TOKEN_DELAY: '1ms',
      FAKE_SERVER_REQUEST_LOG: join(workDir, 'requests.jsonl')
    }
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

const projects = (): Locator => mainWindow.locator('#sidebar').getByRole('navigation', { name: 'Chats' })
const chats = (): Locator => mainWindow.locator('#sidebar').getByRole('list', { name: 'Chats', exact: true })
/** A project's name in its heading: the fold button, or the text of one without chats. */
const projectRow = (name: string): Locator =>
  projects().locator('[data-heading]').getByTitle(name, { exact: true })
const chatsOf = (name: string): Locator => projects().getByRole('list', { name, exact: true })
const mainNav = (): Locator => mainWindow.getByRole('navigation', { name: 'Main' })
const box = (target: Locator): Promise<Box> => target.boundingBox() as Promise<Box>
/** The box of a row's name: the innermost element with the text. */
const nameBox = (row: Locator, name: string): Promise<Box> => box(row.getByText(name, { exact: true }))
const right = ({ x, width }: Box): number => x + width
const middle = ({ y, height }: Box): number => y + height / 2

async function settled(): Promise<void> {
  await mainWindow.evaluate(async () => {
    const moving = document.getElementById('root')?.getAnimations({ subtree: true }) ?? []
    // Not the ones on a scroll timeline (a cut text's fade): they never finish.
    const timed = moving.filter((animation) => animation.timeline === document.timeline)
    await Promise.allSettled(timed.map((animation) => animation.finished))
  })
}

async function newProject(name: string): Promise<void> {
  await mainNav().getByRole('button', { name: 'New project' }).click()
  const dialog = mainWindow.getByRole('dialog', { name: 'New project' })
  await dialog.getByRole('textbox', { name: 'Name' }).fill(name)
  await dialog.getByRole('button', { name: 'Create' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(mainWindow.getByRole('button', { name: `Project: ${name}`, exact: true })).toBeVisible()
  await expect(projectRow(name)).toBeVisible()
}

/** Sends a message in a new chat, waits for its answer and gives the chat this title; its id. */
async function newChat(title: string): Promise<string> {
  const before = new Set(
    (await core<{ chats: { id: string }[] }>('GET', '/api/chats')).chats.map(({ id }) => id)
  )
  // A chat in no project, whatever is open.
  await mainNav().getByRole('button', { name: 'New chat' }).click()
  const picker = mainWindow.getByRole('button', { name: /^Project: / })
  await expect(picker).toBeVisible()
  if ((await picker.getAttribute('aria-label')) !== 'Project: No project') {
    await picker.click()
    await mainWindow.getByRole('menuitemradio', { name: 'No project', exact: true }).click()
    await expect(picker).toHaveAccessibleName('Project: No project')
  }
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

/** Opens a project's page from the menu of its heading. */
async function openPage(name: string): Promise<void> {
  await rowActions(name).click()
  await mainWindow.getByRole('menuitem', { name: 'Project settings' }).click()
  // The closed menu has given the focus back by the time the page is there; another menu can be opened then.
  await expect(mainWindow.getByRole('menu')).toHaveCount(0)
  await expect(mainWindow.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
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
  await writeFile(join(workDir, 'reply.md'), `${copied} ${other}\n`)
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
  // Older than the trip, so that the order by name isn't the one by last activity.
  await newChat('Apple pie')
  await newChat('Trip to Lisbon')
  const { projects: made } = await core<{ projects: { id: string; name: string }[] }>('GET', '/api/projects')
  await core('PATCH', `/api/chats/${inProject}`, {
    projectId: made.find(({ name }) => name === 'Taxes 2026')!.id
  })

  // The window hears of it from core; the project starts unfolded.
  await expect(projectRow('Taxes 2026')).toHaveAttribute('aria-expanded', 'true')
  await expect(chatsOf('Taxes 2026').getByTitle('Standard deduction')).toBeVisible()
  await expect(chats().getByTitle('Standard deduction')).toHaveCount(0)
  await expect(chats().getByTitle('Trip to Lisbon')).toBeVisible()
  await projectRow('Taxes 2026').click()
  await expect(projects().getByTitle('Standard deduction')).toHaveCount(0)

  const looseTitles = (): Promise<(string | null)[]> =>
    chats()
      .locator('[data-chat-row]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute('title')))
  await expect.poll(looseTitles).toEqual(['Trip to Lisbon', 'Apple pie'])
  await rowActions('Chats').click()
  await mainWindow.getByRole('menuitemradio', { name: 'Name', exact: true }).click()
  await expect.poll(looseTitles).toEqual(['Apple pie', 'Trip to Lisbon'])

  await app.close()
  await launch()
  await coreReady()

  await expect(projectRow('Taxes 2026')).toHaveAttribute('aria-expanded', 'false')
  await expect(projects().getByTitle('Standard deduction')).toHaveCount(0)
  await expect(projectRow(longName)).not.toHaveAttribute('aria-expanded')
  await expect.poll(looseTitles).toEqual(['Apple pie', 'Trip to Lisbon'])
  await projectRow('Taxes 2026').click()
  await expect(chatsOf('Taxes 2026').getByTitle('Standard deduction')).toBeVisible()
})

for (const size of [{ width: 1200, height: 800 }, windowMinSize]) {
  test(`the sidebar and the page fit a window of ${size.width} × ${size.height}`, async () => {
    await resize(size)
    await openPage(longName)
    const heading = mainWindow.getByRole('heading', { level: 1, name: longName })
    await expect(heading).toBeVisible()

    const headingOf = (name: string): Locator =>
      projects()
        .locator('[data-heading]')
        .filter({ has: mainWindow.getByTitle(name, { exact: true }) })
    const left = (await box(headingOf('Taxes 2026'))).x
    const project = await nameBox(projectRow('Taxes 2026'), 'Taxes 2026')
    const nested = await nameBox(projects().getByTitle('Standard deduction'), 'Standard deduction')
    const other = await nameBox(chats().getByTitle('Trip to Lisbon'), 'Trip to Lisbon')
    // Headings start 10px in, rows 24px.
    expect(project.x).toBe(left + 10)
    expect(nested.x).toBe(left + 24)
    expect(other.x).toBe(left + 24)

    for (const name of ['Taxes 2026', longName]) {
      expect(right(await box(headingOf(name)))).toBeLessThanOrEqual(sidebarWidth)
      const buttons = [
        await box(rowActions(name)),
        await box(headingOf(name).getByRole('button', { name: `New chat in ${name}` }))
      ]
      for (const button of buttons) {
        expect(Math.abs(middle(button) - middle(await box(projectRow(name))))).toBeLessThanOrEqual(1)
      }
      expect(right(await box(projectRow(name)))).toBeLessThanOrEqual(buttons[1].x)
    }

    // Reached by keyboard, the name fills its whole heading, under the buttons too.
    const fill = (target: Locator): Promise<string> =>
      target.evaluate((element) => getComputedStyle(element).backgroundColor)
    const none = 'rgba(0, 0, 0, 0)'
    await headingOf('Taxes 2026').getByRole('button', { name: 'New chat in Taxes 2026' }).focus()
    expect(await fill(headingOf('Taxes 2026'))).toBe(none)
    await mainWindow.keyboard.press('Shift+Tab')
    await expect(projectRow('Taxes 2026')).toBeFocused()
    expect(await fill(headingOf('Taxes 2026'))).not.toBe(none)
    expect(await fill(projectRow('Taxes 2026'))).toBe(none)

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
  // Only Taxes has a chat, so it is the only one with anything to fold.
  await projectRow('Taxes 2026').click()
  await expect(projectRow('Taxes 2026')).toHaveAttribute('aria-expanded', 'false')

  const heading = await box(mainWindow.getByRole('heading', { level: 2, name: 'Chats', exact: true }))
  const list = await box(mainWindow.locator('#sidebar .overflow-y-auto'))

  expect(await mainWindow.evaluate(() => innerHeight)).toBeLessThanOrEqual(windowMinSize.height)
  expect(heading.y).toBeGreaterThanOrEqual(list.y)
  expect(heading.y + heading.height).toBeLessThanOrEqual(list.y + list.height)
})

/** The bodies of the chat requests the fake model server saw, as their JSON lines. */
async function requests(): Promise<string[]> {
  const log = await readFile(join(workDir, 'requests.jsonl'), 'utf8').catch(() => '')
  return log.split('\n').filter((line) => line !== '')
}

const rowActions = (name: string): Locator =>
  mainWindow.locator('#sidebar').getByRole('button', { name: `Actions for ${name}`, exact: true })

test('a chat is moved into a project, answered with its instructions, and goes with it', async () => {
  test.slow()
  await resize({ width: 1200, height: 800 })
  const instructions = 'Always quote the form number.'
  await newChat('Move me')
  await newChat('Stays outside')
  await newProject('Flow')
  await openPage('Flow')

  // It isn't open, so it has no … button.
  await expect(rowActions('Move me')).toHaveCount(0)
  await chats().getByTitle('Move me').click({ button: 'right' })
  await mainWindow.getByRole('menuitem', { name: 'Move to project' }).click()
  await mainWindow.getByRole('menuitemradio', { name: 'Flow', exact: true }).click()
  await expect(chatsOf('Flow').getByTitle('Move me')).toBeVisible()
  await expect(chats().getByTitle('Move me')).toHaveCount(0)

  const field = mainWindow.getByRole('textbox', { name: 'Instructions' })
  // A group takes the bottom border off its last child; the box must not be that child.
  await expect(field).toHaveCSS('border-bottom-width', '1px')
  await field.fill(instructions)
  await field.press('Tab')
  await expect
    .poll(async () => {
      const list = await core<{ projects: { instructions: string }[] }>('GET', '/api/projects')
      return list.projects.some((item) => item.instructions === instructions)
    })
    .toBe(true)

  await projects().getByRole('button', { name: 'New chat in Flow', exact: true }).click()
  await expect(mainWindow.getByRole('button', { name: 'Project: Flow' })).toBeVisible()
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  await expect(message).toBeFocused()
  await message.fill('Question in Flow')
  await message.press('Enter')
  await expect
    .poll(async () =>
      (await requests()).some((line) => line.includes('Question in Flow') && line.includes(instructions))
    )
    .toBe(true)

  // The picker under the message box moves an open chat in and out.
  await chats().getByTitle('Stays outside').click()
  const pick = async (from: string, to: string): Promise<void> => {
    await mainWindow.getByRole('button', { name: `Project: ${from}`, exact: true }).click()
    await mainWindow.getByRole('menuitemradio', { name: to, exact: true }).click()
    await expect(mainWindow.getByRole('button', { name: `Project: ${to}`, exact: true })).toBeVisible()
  }
  await pick('No project', 'Flow')
  await expect(chatsOf('Flow').getByTitle('Stays outside')).toBeVisible()
  await expect(chats().getByTitle('Stays outside')).toHaveCount(0)
  await pick('Flow', 'No project')
  await expect(chats().getByTitle('Stays outside')).toBeVisible()

  await rowActions('Flow').click()
  await mainWindow.getByRole('menuitem', { name: 'Delete' }).click()
  const dialog = mainWindow.getByRole('dialog', { name: 'Delete project' })
  await expect(dialog).toContainText('Its 2 chats and instructions are deleted too.')
  await dialog.getByRole('button', { name: 'Delete' }).click()

  await expect(projectRow('Flow')).toHaveCount(0)
  await expect(mainWindow.locator('#sidebar').getByTitle('Move me')).toHaveCount(0)
  await expect(mainWindow.locator('#sidebar').getByTitle('Question in Flow')).toHaveCount(0)
  await expect(chats().getByTitle('Stays outside')).toBeVisible()
  await expect(message).toBeVisible()
})

const titleBarButtons = 176
const longTitle =
  'What the standard deduction is this year and which receipts to keep for the next one, in detail'
const inUse = 'There is already a project with this name.'

const rounded = ({ x, y, width, height }: Box): Box => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.round(width),
  height: Math.round(height)
})

const inner = (): Promise<{ width: number; height: number }> =>
  mainWindow.evaluate(() => ({ width: innerWidth, height: innerHeight }))

async function insideWindow(target: Locator): Promise<Box> {
  const found = await box(target)
  const { width, height } = await inner()
  expect(found.x).toBeGreaterThanOrEqual(0)
  expect(found.y).toBeGreaterThanOrEqual(0)
  expect(right(found)).toBeLessThanOrEqual(width)
  expect(found.y + found.height).toBeLessThanOrEqual(height)
  return found
}

/** The menu once it has stopped growing into place. */
async function opened(menu: Locator): Promise<Locator> {
  await menu.evaluate((element) =>
    Promise.allSettled(element.getAnimations().map((animation) => animation.finished))
  )
  return menu
}

/** It takes a click at its middle, and the title bar's drag region doesn't have it: 'none' is below that region. */
async function clickable(target: Locator, region = 'no-drag'): Promise<void> {
  const found = await target.evaluate((element) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    const hit = document.elementFromPoint(x + width / 2, y + height / 2)
    return {
      hit: element === hit || element.contains(hit),
      region: getComputedStyle(element).getPropertyValue('-webkit-app-region')
    }
  })
  expect(found).toEqual({ hit: true, region })
}

/** All of the message is drawn: nothing cuts it or lies over its corners. */
async function whole(target: Locator): Promise<Box> {
  await expect(target).toHaveText(inUse)
  const found = await insideWindow(target)
  const cut = await target.evaluate((element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect()
    const corners = [
      [left + 4, top + 4],
      [right - 4, top + 4],
      [left + 4, bottom - 4],
      [right - 4, bottom - 4]
    ]
    return {
      covered: corners.filter(([x, y]) => !element.contains(document.elementFromPoint(x, y))).length,
      overflow: element.scrollWidth - element.clientWidth
    }
  })
  expect(cut).toEqual({ covered: 0, overflow: 0 })
  return found
}

async function toggled(open: boolean, id: 'sidebar' | 'panel'): Promise<void> {
  const isOpen = async (): Promise<boolean> =>
    id === 'sidebar'
      ? (await mainWindow.locator('#sidebar').getAttribute('data-state')) === 'open'
      : (await mainWindow.getByRole('region', { name: 'Side panel' }).count()) > 0
  if ((await isOpen()) !== open) {
    if (id === 'sidebar') await mainWindow.keyboard.press('Control+b')
    else await mainWindow.getByRole('button', { name: 'Side panel', exact: true }).click()
    await expect.poll(isOpen).toBe(open)
  }
  await settled()
}

/** The header's parts from the left: nothing overlaps, the title keeps 80px, all end before the title bar's buttons. */
async function header(label: string, archived: boolean): Promise<void> {
  const main = mainWindow.getByRole('main')
  const parts: [string, Locator][] = [
    ['title', main.getByRole('heading', { level: 1 })],
    ...(archived
      ? ([
          ['archived', main.getByText('Archived', { exact: true })],
          ['unarchive', main.getByRole('button', { name: 'Unarchive' })]
        ] as [string, Locator][])
      : [])
  ]
  const boxes: [string, Box][] = []
  for (const [name, target] of parts) boxes.push([name, rounded(await box(target))])
  const panel = mainWindow.getByRole('region', { name: 'Side panel' })
  const panelOpen = (await panel.count()) > 0
  const end = panelOpen ? (await box(panel)).x : (await inner()).width - titleBarButtons
  console.log(
    `${label}: ends at ${Math.max(...boxes.map(([, found]) => right(found)))} of ${Math.round(end)}; ` +
      boxes.map(([name, found]) => `${name} ${found.x}+${found.width}`).join(', ')
  )
  boxes.slice(1).forEach(([, found], i) => expect(found.x).toBeGreaterThanOrEqual(right(boxes[i][1]) - 1))
  for (const [, found] of boxes) expect(right(found)).toBeLessThanOrEqual(end + 1)
  expect(boxes.find(([name]) => name === 'title')![1].width).toBeGreaterThanOrEqual(80)
}

for (const size of [{ width: 1200, height: 800 }, windowMinSize]) {
  const at = `${size.width}×${size.height}`
  test(`the menus, the header, the dialog and the rename error fit ${at}`, async () => {
    test.slow()
    await resize(size)
    await toggled(true, 'sidebar')
    type Project = { id: string; name: string }
    const listed = async (): Promise<Project[]> =>
      (await core<{ projects: Project[] }>('GET', '/api/projects')).projects
    for (let i = (await listed()).length; i < 12; i++) {
      await core('POST', '/api/projects', { name: `Filler ${i}` })
    }
    const long = (await listed()).find(({ name }) => name === longName)!

    // 1. The submenu of the sidebar's last row.
    const title = `Last row ${at}`
    const id = await newChat(title)
    await core('PATCH', `/api/chats/${id}`, { archived: true })
    const archived = mainWindow.locator('#sidebar').getByRole('button', { name: 'Archived', exact: true })
    if ((await archived.getAttribute('aria-expanded')) !== 'true') await archived.click()
    const last = mainWindow.locator('#sidebar [data-chat-row]').last()
    await last.scrollIntoViewIfNeeded()
    await last.click()
    await rowActions((await last.getAttribute('title'))!).click()
    await mainWindow.getByRole('menuitem', { name: 'Move to project' }).click()
    const create = mainWindow.getByRole('menuitem', { name: 'New project…' })
    await expect(create).toBeVisible()
    const submenu = mainWindow.getByRole('menu').last()
    await submenu.evaluate((element) =>
      Promise.allSettled(element.getAnimations().map((animation) => animation.finished))
    )
    const [menuBox, createBox] = [await insideWindow(submenu), await insideWindow(create)]
    const names = mainWindow.getByRole('menuitemradio').nth(1).locator('..')
    const scroll = await names.evaluate(({ scrollHeight, clientHeight }) => ({ scrollHeight, clientHeight }))
    console.log(
      `${at} submenu ${JSON.stringify(rounded(menuBox))}, New project… ${JSON.stringify(rounded(createBox))}, ` +
        `names ${scroll.scrollHeight} in ${scroll.clientHeight}`
    )
    expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight)
    expect(scroll.clientHeight).toBeLessThanOrEqual(178)
    await mainWindow.keyboard.press('Escape')
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByRole('menu')).toHaveCount(0)

    // The menu of the sidebar's lowest heading.
    await rowActions('Archived').click()
    await insideWindow(await opened(mainWindow.getByRole('menu')))
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByRole('menu')).toHaveCount(0)

    // 2 and 3. The header of a chat with a long title in the project with the long name.
    const chatId = await newChat(`${longTitle} ${at}`)
    await core('PATCH', `/api/chats/${chatId}`, { projectId: long.id })
    // Its project has a chat to sort now.
    await rowActions(longName).scrollIntoViewIfNeeded()
    await rowActions(longName).click()
    await mainWindow.getByRole('menuitem', { name: /^Sort by/ }).click()
    await expect(mainWindow.getByRole('menuitemradio')).toHaveCount(3)
    const sorts = await insideWindow(await opened(mainWindow.getByRole('menu').last()))
    console.log(`${at} sort submenu ${JSON.stringify(rounded(sorts))}`)
    await mainWindow.keyboard.press('Escape')
    await mainWindow.keyboard.press('Escape')
    await expect(mainWindow.getByRole('menu')).toHaveCount(0)
    await chatsOf(longName).getByTitle(`${longTitle} ${at}`).click()
    const picker = mainWindow.getByRole('button', { name: `Project: ${longName}` })
    await expect(picker).toBeVisible()
    const model = mainWindow.getByRole('button', { name: /^Model: / })
    for (const isArchived of [false, true]) {
      await core('PATCH', `/api/chats/${chatId}`, { archived: isArchived })
      await expect(mainWindow.getByRole('button', { name: 'Unarchive' })).toHaveCount(isArchived ? 1 : 0)
      for (const sidebar of [true, false]) {
        for (const panel of [false, true]) {
          // A narrow window has room for one of the two: the second to open closes the first.
          await toggled(panel, 'panel')
          await toggled(sidebar, 'sidebar')
          const sidebarIs = await mainWindow.locator('#sidebar').getAttribute('data-state')
          const panelIs = (await mainWindow.getByRole('region', { name: 'Side panel' }).count()) > 0
          await header(
            `${at} ${isArchived ? 'archived' : 'open'} sidebar=${sidebarIs} panel=${panelIs}`,
            isArchived
          )
          const [pickerBox, modelBox] = [await insideWindow(picker), await insideWindow(model)]
          expect(right(pickerBox)).toBeLessThanOrEqual(modelBox.x)
          await clickable(picker, 'none')
          const cut = await picker
            .getByText(longName, { exact: true })
            .evaluate((element) => element.scrollWidth - element.clientWidth)
          expect(cut).toBeGreaterThan(0)
          console.log(
            `${at} picker ${JSON.stringify(rounded(pickerBox))}, model ${JSON.stringify(rounded(modelBox))}`
          )
          if (isArchived) await clickable(mainWindow.getByRole('button', { name: 'Unarchive' }))
        }
      }
    }
    await toggled(false, 'panel')
    await toggled(true, 'sidebar')
    // 3 and 4. A heading's name field and its message.
    await openPage(longName)
    const rename = async (): Promise<void> => {
      await mainWindow.getByRole('menuitem', { name: 'Rename' }).click()
    }
    // Another of the headings the sidebar draws.
    const other = projects().locator('[data-heading]').nth(1).locator('[title]').first()
    await rowActions((await other.getAttribute('title'))!).click()
    await rename()
    const rowField = mainWindow.locator('#sidebar').getByRole('textbox', { name: 'Project name' })
    await expect(rowField).toBeFocused()
    await clickable(rowField, 'none')
    await rowField.fill(longName)
    await rowField.press('Enter')
    const rowError = await whole(mainWindow.locator('#sidebar').getByRole('alert'))
    console.log(`${at} sidebar error ${JSON.stringify(rounded(rowError))}`)
    expect(right(rowError)).toBeLessThanOrEqual(sidebarWidth)
    await rowField.press('Escape')

    // 5. The delete dialog of the 80-character name.
    await rowActions(longName).click()
    await mainWindow.getByRole('menuitem', { name: 'Delete' }).click()
    const dialog = mainWindow.getByRole('dialog', { name: 'Delete project' })
    await expect(dialog).toBeVisible()
    await dialog.evaluate((element) =>
      Promise.allSettled(element.getAnimations().map((animation) => animation.finished))
    )
    console.log(`${at} delete dialog ${JSON.stringify(rounded(await insideWindow(dialog)))}`)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
  })
}

const files = (): Locator => mainWindow.getByRole('main').getByRole('region', { name: 'Files' })
const fileRows = (): Locator => files().getByRole('listitem')
const opener = (name: string): Locator => files().getByRole('button', { name: `Open ${name}`, exact: true })
const addFiles = (paths: string[]): Promise<void> =>
  mainWindow.getByRole('main').locator('input[type="file"]').setInputFiles(paths)

/** Writes a file to add; its path. */
async function onDisk(name: string, content: string | Buffer): Promise<string> {
  const path = join(workDir, name)
  await writeFile(path, content)
  return path
}

/** Holds the text recognition until the returned function is called; every page then says this. */
async function holdRecognition(text: string): Promise<() => Promise<void>> {
  const { promise, resolve } = Promise.withResolvers<void>()
  await mainWindow.route('**/api/attachments/ocr', async (call) => {
    await promise
    await call.fulfill({
      json: { texts: [text], language: 'en-US', unsure: [] },
      headers: { 'Access-Control-Allow-Origin': '*' }
    })
  })
  return async () => {
    resolve()
    // The route stays: `unroute` loses a request that is held at that moment, and the next file's upload often is.
    await expect(files().getByText(/^Page \d/)).toHaveCount(0)
  }
}

async function emulateFocus(): Promise<void> {
  // The focus is emulated: taking the real one would take it from the developer.
  const cdp = await mainWindow.context().newCDPSession(mainWindow)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
}

test("an answer's sentence leads to the project's file, until that is removed", async () => {
  test.slow()
  await emulateFocus()
  await resize({ width: 1200, height: 800 })
  await newProject('Lighthouse')
  await openPage('Lighthouse')
  const tower = [
    ...Array.from({ length: 300 }, (_, i) => `Page ${i + 1} of the album is empty.`),
    copied,
    'Visitors climb the spiral staircase during summer weekends.'
  ].join('\n\n')
  await addFiles([
    await onDisk('tower.txt', tower),
    await onDisk('paper.pdf', minimalPdf(['A paper about the tides of the northern coast.']))
  ])
  await expect(fileRows()).toHaveText(['paper.pdf', 'tower.txt'], { timeout: 20_000 })

  await projects().getByRole('button', { name: 'New chat in Lighthouse', exact: true }).click()
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  await message.fill('Which notebook did the lighthouse keeper read?')
  await message.press('Enter')
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const linked = conversation.locator('[aria-description="Closest passage: tower.txt"]')
  await expect(linked).toHaveAccessibleName('tower', { timeout: 20_000 })
  await expect(conversation.locator('[data-linked]')).toHaveText(copied)
  await expect(conversation.locator('[aria-description^="Closest passage"]')).toHaveCount(1)

  await linked.focus()
  await mainWindow.keyboard.press('Enter')
  const panel = mainWindow.getByRole('region', { name: 'Side panel' })
  await expect(panel.getByRole('tab', { name: 'tower.txt', selected: true })).toBeVisible()
  await expect(panel.locator('[data-place]').filter({ hasText: copied })).toBeVisible()
  await mainWindow.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(linked).toBeFocused()

  await openPage('Lighthouse')
  await opener('tower.txt').hover()
  await files().getByRole('button', { name: 'Remove tower.txt' }).click()
  await expect(fileRows()).toHaveText(['paper.pdf'])
  await chatsOf('Lighthouse').locator('[data-chat-row]').click()
  await expect(conversation.getByText(copied)).toBeVisible()
  await expect(conversation.locator('[aria-description^="Closest passage"]')).toHaveCount(0)
})

test('a file is still being read after a visit to a chat', async () => {
  await newProject('Scans')
  await openPage('Scans')
  const release = await holdRecognition('what the scanned page says')
  // Too little text for a page, so it is recognised.
  await addFiles([await onDisk('scan.pdf', minimalPdf(['Short'])), await onDisk('next.txt', 'The next one.')])
  await expect(fileRows()).toHaveText(['scan.pdfPage 0 of 1', 'next.txtReading…'])

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await expect(mainWindow.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await openPage('Scans')
  await expect(fileRows()).toHaveText(['scan.pdfPage 0 of 1', 'next.txtReading…'])

  await release()
  await expect(fileRows()).toHaveText(['next.txt', 'scan.pdf'])
})

for (const size of [{ width: 1200, height: 800 }, windowMinSize]) {
  const at = `${size.width}×${size.height}`
  test(`the files of a project fit ${at}`, async () => {
    test.slow()
    await emulateFocus()
    await resize(size)
    await toggled(true, 'sidebar')
    // In capitals, so that it is wider than the page.
    const name = (label: string): string =>
      `${label} ${'OF THE EXTRAORDINARY GENERAL MEETING '.repeat(3)}`.slice(0, 96)
    const states: Pick<ProjectFile, 'index'>[] = [
      { index: { state: 'waiting' } },
      { index: { state: 'indexing', done: 42, total: 100 } },
      { index: { state: 'failed' } },
      {}
    ]
    const others = Array.from({ length: 49 }, (_, i): ProjectFile => ({
      id: `file-${i}`,
      name: `${name(`Receipt ${i}`)}.txt`,
      kind: 'text',
      mime: 'text/plain',
      size: 5,
      tokens: 2,
      ...states[i % states.length]
    }))
    // Without an embedding model core indexes nothing: the window is told of more files than core has, in every state.
    let told = others.slice(0, states.length)
    const route = '**/api/projects/*/files'
    await mainWindow.route(route, async (call) => {
      if (call.request().method() !== 'GET') return call.continue()
      const response = await call.fetch()
      const list = (await response.json()) as { files: ProjectFile[] }
      await call.fulfill({ response, json: { ...list, files: [...list.files, ...told] } })
    })
    await newProject(`Files ${at}`)
    await openPage(`Files ${at}`)
    await expect(fileRows()).toHaveCount(states.length)

    const release = await holdRecognition('what the scanned page says')
    const added = `${name('Minutes')}.pdf`
    expect(added).toHaveLength(100)
    await addFiles([await onDisk(added, minimalPdf(['Short'])), await onDisk('photo.png', 'x')])
    const ends = ['Page 0 of 1', 'Waiting', 'Indexing 42%', 'Found by its words only']
    await expect(files().getByText(ends[0])).toBeVisible()

    const scroller = mainWindow.getByRole('main').locator('[data-scroller]')
    const sideways = (): Promise<number> =>
      scroller.evaluate((element) => element.scrollWidth - element.clientWidth)
    const row = (file: string): Locator =>
      fileRows().filter({ has: mainWindow.getByTitle(file, { exact: true }) })
    /** Where the end texts end; each file's name is cut before its own. */
    const edges = async (): Promise<number[]> => {
      const found: number[] = []
      for (const end of ends) {
        const text = files().getByText(end)
        const title = fileRows().filter({ hasText: end }).locator('[title]')
        const [textBox, titleBox] = [await box(text), await box(title)]
        expect(right(titleBox)).toBeLessThanOrEqual(textBox.x)
        // A file's title is on its button, and the text that is cut stands inside it.
        const cut = await title.evaluate((element) =>
          [element, ...element.querySelectorAll('*')].some((node) => node.scrollWidth > node.clientWidth)
        )
        expect(cut).toBe(true)
        found.push(right(textBox))
      }
      return found
    }

    // 1. The end texts stand on one edge, also while a row's remove button shows.
    const quiet = await edges()
    await row(others[0].name).hover()
    const hovered = await edges()
    for (const edge of [...quiet, ...hovered]) expect(edge).toBeCloseTo(quiet[0], 1)
    expect(await sideways()).toBe(0)

    // 2. A row is as high while its file is read as once it is there.
    const heights = [(await box(row(added))).height]
    told = others
    await release()
    await expect(opener(added)).toBeVisible()
    heights.push((await box(row(added))).height)
    expect(heights[1]).toBe(heights[0])

    // 3. The last of 50 files is whole above the window's edge, and the page says that it is full.
    await expect(fileRows()).toHaveCount(51)
    await expect(files().getByText(/^This project has 50 files, the most it can hold\./)).toBeVisible()
    await expect(files().getByRole('button', { name: 'Add files' })).toBeDisabled()
    await scroller.evaluate((element) => element.scrollTo(0, element.scrollHeight))
    const last = await insideWindow(fileRows().last())
    const { height } = await inner()
    expect(await sideways()).toBe(0)

    // 4. The file in the side panel, and the focus back on its name.
    await opener(added).click()
    const panel = mainWindow.getByRole('region', { name: 'Side panel' })
    await expect(panel.getByRole('tab', { name: added, selected: true })).toBeVisible()
    await expect(panel.getByRole('tabpanel').locator('canvas').first()).toBeVisible()
    await settled()
    const panelBox = await insideWindow(panel)
    await mainWindow.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(opener(added)).toBeFocused()

    console.log(
      `${at} files: end texts at ${[...quiet, ...hovered].map((edge) => edge.toFixed(1)).join(' ')}; ` +
        `row ${heights.join(' then ')}; last row ends at ${last.y + last.height} of ${height}; ` +
        `panel ${JSON.stringify(rounded(panelBox))}`
    )
    await mainWindow.unroute(route)
  })
}

test('with many projects the list scrolls, and what is opened or answered in is in sight', async () => {
  test.slow()
  await resize(windowMinSize)
  await core('POST', '/api/projects', { name: 'Far down' })
  const { projects: made } = await core<{ projects: { id: string; name: string }[] }>('GET', '/api/projects')
  const chatId = await newChat('Deep chat')
  await core('PATCH', `/api/chats/${chatId}`, { projectId: made.find(({ name }) => name === 'Far down')!.id })
  // Newer than the chat, so they stand above its project.
  for (let i = 1; i <= 20; i++) await core('POST', '/api/projects', { name: `Many ${i}` })
  await expect(projectRow('Many 20')).toBeVisible()
  const { scrollHeight, clientHeight } = await projects().evaluate((list) => ({
    scrollHeight: list.scrollHeight,
    clientHeight: list.clientHeight
  }))
  expect(scrollHeight).toBeGreaterThan(clientHeight)

  // A fold slides what is in view, and nothing else.
  const slides = (): Promise<{ seen: number; unseen: number; reachable: number }> =>
    projects().evaluate((list) => {
      const view = list.getBoundingClientRect()
      const boxes = list
        .getAnimations({ subtree: true })
        .filter(({ id }) => id === 'fold-slide')
        .map(({ effect }) => (effect as KeyframeEffect).target!)
      const near = boxes.filter((element) => {
        const { top, bottom } = element.getBoundingClientRect()
        return bottom > view.top - view.height && top < view.bottom + view.height
      })
      return {
        seen: near.length,
        unseen: boxes.length - near.length,
        reachable: list.querySelectorAll('[inert] [data-chat-row]').length
      }
    })
  await chats().scrollIntoViewIfNeeded()
  const fold = projects().getByRole('button', { name: 'Chats', exact: true })
  for (const expanded of ['false', 'true']) {
    // In one step with the click: the slide is over in 160 to 300 ms.
    const [, during] = await Promise.all([fold.evaluate((button: HTMLElement) => button.click()), slides()])
    expect(during.seen).toBeGreaterThan(0)
    expect(during.unseen).toBe(0)
    expect(during.reachable).toBe(0)
    await expect(fold).toHaveAttribute('aria-expanded', expanded)
    await expect(projects().locator('[inert]')).toHaveCount(0)
  }

  // Another chat, then this one from the command palette while the list is at its top.
  await mainNav().getByRole('button', { name: 'New chat' }).click()
  await projects().evaluate((list) => list.scrollTo(0, 0))
  const row = projects().getByTitle('Deep chat', { exact: true })
  await expect(row).not.toBeInViewport()
  await mainWindow.keyboard.press('Control+k')
  await mainWindow.getByRole('dialog', { name: 'Command palette' }).getByRole('combobox').fill('Deep chat')
  await mainWindow
    .getByRole('option', { name: /Deep chat/ })
    .first()
    .click()
  await expect(row).toHaveAttribute('aria-current', 'page')
  await expect(row).toBeInViewport({ ratio: 1 })

  // A message in it moves its project to the top.
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  await message.fill('One more')
  await message.press('Enter')
  await expect.poll(async () => (await box(row)).y < (await box(projectRow('Many 20'))).y).toBe(true)
  await expect(row).toBeInViewport({ ratio: 1 })

  // A project made while the list is at its end.
  await projects().evaluate((list) => list.scrollTo(0, list.scrollHeight))
  await newProject('Newest')
  await expect(projectRow('Newest')).toBeInViewport({ ratio: 1 })
  await expect(message).toBeFocused()

  // Opening something is what scrolls: the list then stays where the user leaves it.
  await projects().evaluate((list) => list.scrollTo(0, list.scrollHeight))
  await core('PATCH', `/api/chats/${chatId}`, { title: 'Deep chat, renamed' })
  await expect(projects().getByTitle('Deep chat, renamed')).toHaveCount(1)
  await expect(projectRow('Newest')).not.toBeInViewport()
})

test('a project is dragged up or down among the projects, and keeps its place', async () => {
  test.slow()
  await resize({ width: 1200, height: 800 })
  await projects().evaluate((list) => list.scrollTo(0, 0))
  const names = (): Promise<string[]> =>
    projects()
      .locator('[data-heading] [title]')
      .evaluateAll((all) => all.map((name) => name.getAttribute('title')!))
  // The first is Pinned while a chat is pinned; none is here.
  const [first, second, third, ...rest] = await names()
  const hold = async (name: string): Promise<void> => {
    const { x, y, width, height } = await box(projectRow(name))
    await mainWindow.mouse.move(x + Math.min(width, 60) / 2, y + height / 2)
    await mainWindow.mouse.down()
  }
  const to = async (y: number): Promise<void> => {
    await mainWindow.mouse.move(60, y, { steps: 8 })
  }
  const under = async (name: string): Promise<number> => {
    const { y, height } = await box(
      projects()
        .locator('[data-group]')
        .filter({ has: mainWindow.locator('[data-heading]').getByTitle(name, { exact: true }) })
    )
    return y + height + 2
  }

  await hold(first)
  await to(await under(second))
  await expect(projects().locator('[aria-hidden="true"].bg-primary')).toBeVisible()
  expect(await names()).toEqual([first, second, third, ...rest])
  await mainWindow.mouse.up()
  const moved = [second, first, third, ...rest]
  await expect.poll(names).toEqual(moved)
  await expect(projects().locator('[aria-hidden="true"].bg-primary')).toHaveCount(0)

  // Esc leaves it where it was, and letting go then is no click.
  await hold(third)
  await to((await box(projectRow(second))).y - 4)
  await mainWindow.keyboard.press('Escape')
  await mainWindow.mouse.up()
  expect(await names()).toEqual(moved)

  // Held at the list's end it scrolls there, and the last place is above Chats.
  const view = await box(projects())
  await hold(second)
  await to(view.y + view.height - 2)
  await expect
    .poll(() => projects().evaluate((list) => list.scrollHeight - list.clientHeight - list.scrollTop), {
      timeout: 15_000
    })
    .toBeLessThanOrEqual(1)
  await mainWindow.mouse.up()
  const last = (await names()).filter((name) => !['Pinned', 'Chats', 'Archived'].includes(name)).at(-1)
  expect(last).toBe(second)
  expect((await names()).indexOf('Chats')).toBeGreaterThan((await names()).indexOf(second))

  const order = await names()
  await app.close()
  await launch()
  await coreReady()
  await expect.poll(names).toEqual(order)
})
