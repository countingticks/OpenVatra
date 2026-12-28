import { execFile } from 'child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises'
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
import { windowMinSize } from '../../src/shared/settings'
import { ggufHeader } from './ggufHeader'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels, waitForCore } from './testProfile'

// Nothing here deletes a prompt (it would land in the developer's Recycle Bin) or opens the folder (Explorer).
let app: ElectronApplication
let page: Page
let userDataDir: string

const folder = (): string => join(userDataDir, 'data', 'prompts')
const sizes = [{ width: 1200, height: 800 }, windowMinSize]

async function resize(size: { width: number; height: number }): Promise<void> {
  await app.evaluate(
    ({ BaseWindow }, { width, height }) => BaseWindow.getAllWindows()[0].setSize(width, height),
    size
  )
  await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(size.width)
}

test.describe('in Settings', () => {
  const files = (): Promise<string[]> => readdir(folder()).then((names) => names.sort())
  const read = (file: string): Promise<string> => readFile(join(folder(), file), 'utf8')
  const dialog = (): Locator => page.getByRole('dialog', { name: 'Settings' })
  const body = (): Locator => dialog().getByRole('region', { name: 'Settings body' })
  const row = (name: string): Locator => dialog().getByRole('button', { name: new RegExp(`^${name}`) })
  /** What the window hears when Windows activates it; the test window is never activated. */
  const windowFocused = (): Promise<void> =>
    page.evaluate(() => void window.dispatchEvent(new Event('focus')))

  test.beforeAll(async () => {
    userDataDir = await createUserDataDir()
    app = await electron.launch({ args: appArgs(userDataDir) })
    page = await app.firstWindow()
    await waitForCore(userDataDir)
    await page.getByRole('button', { name: 'Settings' }).click()
    await dialog().getByRole('button', { name: 'Prompts', exact: true }).click()
  })

  test.afterAll(async () => {
    await app.close()
    await removeUserDataDir(userDataDir)
  })

  test('a prompt made in Settings is a file, and a rename renames it', async () => {
    await dialog().getByRole('button', { name: 'New prompt' }).click()
    await expect(dialog().getByRole('textbox', { name: 'Name' })).toBeFocused()
    await dialog().getByRole('textbox', { name: 'Name' }).fill('summary')
    await dialog().getByRole('textbox', { name: 'Description' }).fill('Five points')
    await dialog().getByRole('textbox', { name: 'Text' }).fill('Summarise {{text}}')
    await page.keyboard.press('Control+s')

    await expect(row('summary')).toBeFocused()
    expect(await files()).toEqual(['summary.md'])
    expect(await read('summary.md')).toContain('description: Five points')
    expect(await read('summary.md')).toContain('Summarise {{text}}')

    await row('summary').click()
    // The name corrects itself key by key, and the caret keeps its place.
    const name = dialog().getByRole('textbox', { name: 'Name' })
    await name.fill('')
    await name.pressSequentially('Weekly Plan ')
    await expect(name).toHaveValue('weekly-plan-')
    await name.press('Home')
    await name.pressSequentially('My ')
    await expect(name).toHaveValue('my-weekly-plan-')
    expect(await name.evaluate((e: HTMLInputElement) => e.selectionStart)).toBe(3)
    await name.fill('digest')
    await dialog().getByRole('button', { name: 'Save' }).click()

    await expect(row('digest')).toBeFocused()
    expect(await files()).toEqual(['digest.md'])
  })

  test('what another program writes shows once the window has the focus again', async () => {
    const text = await read('digest.md')
    await writeFile(join(folder(), 'digest.md'), text.replace('Five points', 'Written elsewhere'))
    await windowFocused()
    await expect(row('digest')).toContainText('Written elsewhere')

    await writeFile(join(folder(), 'broken.md'), '---\ndescription: x\nnot a field\n---\ntext\n')
    await windowFocused()
    await expect(dialog().getByText(/^Line 3: /)).toBeVisible()
  })

  test('long names, texts and questions fit, at the usual size and the smallest', async () => {
    const long = 'a-persona-with-the-longest-name-there-is'
    const description = 'A description that goes on and on. '.repeat(4).slice(0, 120)
    await writeFile(
      join(folder(), `${long}.md`),
      `---\ndescription: ${description}\npersona: true\n---\nBe brief.\n`
    )
    await writeFile(join(folder(), 'huge.md'), 'word '.repeat(4000))
    await writeFile(join(folder(), 'A file name that is not a name for a prompt, at all.md'), 'text')
    await windowFocused()
    await expect(row(long)).toBeVisible()

    // The rows are as high as those of the other tabs.
    await resize(sizes[0])
    const height = (locator: Locator): Promise<number> =>
      locator.evaluate((e) => e.getBoundingClientRect().height)
    const item = (filter: Parameters<Locator['filter']>[0]): Locator =>
      body().getByRole('listitem').filter(filter)
    const named = (name: string): Locator => page.getByRole('button', { name: new RegExp(`^${name}`) })
    const folderRow = body().getByRole('region', { name: 'Files' }).locator(':scope > div:last-child > div')
    const heights = {
      folder: await height(folderRow),
      long: await height(item({ has: named(long) })),
      digest: await height(item({ has: named('digest') })),
      broken: await height(item({ hasText: /^broken/ })),
      huge: await height(item({ has: named('huge') }))
    }
    const near = (found: number, wanted: number): void =>
      expect(Math.abs(found - wanted)).toBeLessThanOrEqual(0.5)
    near(heights.long, heights.folder)
    near(heights.digest, heights.long + 1)
    near(heights.broken, heights.digest)
    near(heights.huge, 52)

    for (const size of sizes) {
      await resize(size)

      // No row is wider than the body. Polled: a page slides in from the side.
      await expect.poll(() => body().evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
      await expect
        .poll(() =>
          body().evaluate((e) => {
            const right = e.getBoundingClientRect().left + e.clientWidth
            const rows = [...e.querySelectorAll('li, li *')]
            return Math.max(...rows.map((item) => item.getBoundingClientRect().right - right))
          })
        )
        .toBeLessThanOrEqual(0)

      // The footer of a 20,000-character text is reached by scrolling.
      await row('huge').click()
      const save = dialog().getByRole('button', { name: 'Save' })
      await body().evaluate((e) => (e.scrollTop = e.scrollHeight))
      await expect(save).toBeInViewport({ ratio: 0.99 })
      await dialog().getByRole('button', { name: 'Back to Prompts' }).click()

      // The delete question of the longest persona is whole.
      await row(long).click()
      await dialog().getByRole('button', { name: 'Delete…' }).click()
      const question = dialog().getByRole('alert')
      // Not 1: Chromium's ratio comes out a hair under it for a box on fractional pixels.
      await expect(question).toBeInViewport({ ratio: 0.99 })
      expect(await question.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
      await question.getByRole('button', { name: 'Keep' }).click()
      await dialog().getByRole('button', { name: 'Back to Prompts' }).click()
    }
  })
})

test.describe('in the message box', () => {
  const run = promisify(execFile)
  /** The title row's height, which the menu stays under. */
  const titleRow = 40
  const sixty = Array.from({ length: 60 }, (_, i) => (i === 29 ? 'here {{text}} now' : `line ${i + 1}`))
  let workDir: string

  const box = (): Locator => page.getByRole('textbox', { name: 'Message' })
  const menu = (): Locator => page.getByRole('listbox', { name: 'Commands and prompts' })
  const option = (name: string): Locator => menu().getByRole('option', { name: new RegExp(`^/${name}`) })

  /** The real core.exe is started by the app; only llama-server is replaced, by the fake server from core/testdata. */
  test.beforeAll(async () => {
    workDir = await mkdtemp(join(tmpdir(), 'openvatra-e2e-prompts-'))
    const fakeServer = join(workDir, 'fake-server.exe')
    await run('go', ['build', '-C', 'core', '-o', fakeServer, './testdata/fake-server'])
    const modelsDir = join(workDir, 'models')
    await mkdir(modelsDir)
    await writeFile(join(modelsDir, 'tiny.gguf'), ggufHeader('llama'))

    userDataDir = await createUserDataDir()
    await mkdir(folder(), { recursive: true })
    const prompt = (name: string, text: string, description = `What ${name} is for`): Promise<void> =>
      writeFile(join(folder(), `${name}.md`), `---\ndescription: ${description}\n---\n${text}\n`)
    await prompt('summary', 'Summarise these notes:\n{{text}}\nThank you.')
    await prompt('sixty', sixty.join('\n'))
    await prompt('rezumă', 'Text')
    await prompt(
      'a-prompt-with-the-longest-name-of-all-12',
      'Text',
      'A description that goes on and on. '.repeat(4).slice(0, 120)
    )
    for (const name of [
      'brief',
      'checklist',
      'explain',
      'outline',
      'proofread',
      'reply',
      'rewrite',
      'translate',
      'weekly-sum'
    ]) {
      await prompt(name, 'Text')
    }

    app = await electron.launch({
      args: appArgs(userDataDir),
      env: {
        ...process.env,
        OPENVATRA_E2E: '1',
        FAKE_SERVER_REQUEST_LOG: join(workDir, 'requests.jsonl')
      }
    })
    page = await app.firstWindow()
    // With animations a finished answer keeps its buttons back until its last words have faded in (useHeldAnswer).
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await seedCoreModels(userDataDir, { llamaServerPath: fakeServer, modelsDir })
  })

  test.afterAll(async () => {
    await app.close().catch(() => undefined)
    await removeUserDataDir(userDataDir)
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })

  /** The layer that draws a text box's text while a name in it is marked. */
  const layerOf = (field: Locator): Locator => field.locator('..').locator('> [aria-hidden="true"]')
  const color = (locator: Locator): Promise<string> => locator.evaluate((e) => getComputedStyle(e).color)
  const seeThrough = 'rgba(0, 0, 0, 0)'
  /** What must be the same of a text box and its layer for their lines to be in one place. */
  const placing = (locator: Locator): Promise<Record<string, number>> =>
    locator.evaluate((e) => ({
      width: e.clientWidth,
      height: e.clientHeight,
      scrollHeight: e.scrollHeight,
      scrollTop: e.scrollTop
    }))

  test('a name in the box is drawn in place, also while an input method composes', async () => {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    const layer = layerOf(box())
    const names = layer.locator('span')
    const compose = (text: string): Promise<unknown> =>
      cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    const commit = (text: string): Promise<unknown> => cdp.send('Input.insertText', { text })

    // The layer draws the text, the box its caret and a see-through selection.
    await box().pressSequentially('/summary ')
    await expect(names).toHaveText(['/summary'])
    // Polled, here and below: with reduced motion a colour takes a frame to change.
    await expect.poll(() => color(box())).toBe(seeThrough)
    expect(await color(layer)).not.toBe(seeThrough)
    expect(await color(names)).not.toBe(await color(layer))
    const tint = await names.evaluate((e) => getComputedStyle(e).backgroundColor)
    expect(tint).not.toBe(seeThrough)
    const selection = await box().evaluate((e) => getComputedStyle(e, '::selection').backgroundColor)
    expect(selection).toMatch(/0\.38\)$/)

    // Composing: the box draws, the tint stays.
    await compose('rezu')
    await expect(box()).toHaveValue('/summary rezu')
    await expect.poll(() => color(box())).not.toBe(seeThrough)
    await expect.poll(() => color(layer)).toBe(seeThrough)
    await expect.poll(() => color(names)).toBe(seeThrough)
    expect(await names.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(tint)
    await commit('rezumat')
    await expect(box()).toHaveValue('/summary rezumat')
    await expect.poll(() => color(box())).toBe(seeThrough)
    expect(await color(layer)).not.toBe(seeThrough)
    await expect(layer).toHaveText('/summary rezumat')

    // A name that was composed counts as a typed one.
    await box().pressSequentially(' /')
    await compose('rezumă')
    await commit('rezumă')
    await expect(box()).toHaveValue('/summary rezumat /rezumă')
    await expect(names).toHaveText(['/summary', '/rezumă'])

    // Long lines, names that wrap and a scrollbar.
    const long = `Read ${'/a-prompt-with-the-longest-name-of-all-12 '.repeat(8)}`
    const lines = Array.from({ length: 20 }, (_, i) => (i === 3 || i === 12 ? long : `line ${i + 1}`))
    await box().fill(lines.join('\n'))
    await expect(names).toHaveCount(16)
    for (const size of sizes) {
      await resize(size)
      const wrapped = await names.evaluateAll(
        (all) => all.filter((name) => name.getClientRects().length > 1).length
      )
      expect(wrapped).toBeGreaterThan(0)
      for (const share of [1, 0.5]) {
        await box().evaluate((e, part) => (e.scrollTop = (e.scrollHeight - e.clientHeight) * part), share)
        await expect.poll(() => placing(layer)).toEqual(await placing(box()))
        const found = await placing(box())
        console.log(
          size.width,
          size.height,
          share,
          JSON.stringify(found),
          JSON.stringify(await placing(layer))
        )
        expect(found.scrollTop).toBeGreaterThan(0)
      }
    }
    await resize(sizes[0])

    await page.emulateMedia({ forcedColors: 'active' })
    await expect(layer).toBeHidden()
    expect(await color(box())).not.toBe(seeThrough)
    await page.emulateMedia({ forcedColors: null })
    await expect(layer).toBeVisible()

    await box().fill('')
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false })
    await cdp.detach()
  })

  test('picking a prompt puts its name in place of the word, and Ctrl+Z gives the word back', async () => {
    await box().pressSequentially('read  and stop')
    for (let i = 0; i < ' and stop'.length; i++) await box().press('ArrowLeft')
    await box().pressSequentially('/sum')
    await expect(option('summary')).toBeVisible()

    await box().press('Enter')

    await expect(box()).toHaveValue('read /summary and stop')
    expect(await box().evaluate((e: HTMLTextAreaElement) => e.selectionStart)).toBe('read /summary '.length)
    await expect(menu()).toHaveCount(0)

    await box().press('Control+z')

    await expect(box()).toHaveValue('read /sum and stop')
    await expect(option('summary')).toBeVisible()
    await box().fill('')
  })

  test('the marked row stays in sight while the window shrinks', async () => {
    await resize(sizes[0])
    await box().fill('/')
    await box().press('ArrowUp')
    const last = menu().getByRole('option').last()
    await expect(last).toHaveAttribute('aria-selected', 'true')
    await resize(sizes[1])
    const boxOf = (locator: Locator): Promise<{ top: number; bottom: number; height: number }> =>
      locator.evaluate((e) => {
        const { top, bottom, height } = e.getBoundingClientRect()
        return { top, bottom, height }
      })
    await expect.poll(async () => (await boxOf(menu())).height).toBeLessThan(200)
    const [own, marked] = [await boxOf(menu()), await boxOf(last)]
    expect(marked.top).toBeGreaterThanOrEqual(own.top)
    expect(marked.bottom).toBeLessThanOrEqual(own.bottom)
    await box().fill('')
    await resize(sizes[0])
  })

  /** At both sizes: the menu's top is under the title row, its last row can be reached and no row is wider than it. */
  async function measure(): Promise<void> {
    for (const size of sizes) {
      await resize(size)
      await box().fill('/')
      await expect(option('weekly-sum')).toBeAttached()
      // The last row, one press up from the first, scrolls into view.
      await box().press('ArrowUp')
      await expect(menu().getByRole('option').last()).toHaveAttribute('aria-selected', 'true')
      const found = await menu().evaluate((e) => {
        const own = e.getBoundingClientRect()
        const rows = [...e.querySelectorAll('[role="option"]')].map((row) => row.getBoundingClientRect())
        const last = rows[rows.length - 1]
        return {
          top: Math.round(own.top),
          height: Math.round(own.height),
          rows: rows.length,
          wider: e.scrollWidth - e.clientWidth,
          past: Math.round(Math.max(...rows.map((row) => row.right - own.right))),
          lastShown: last.top >= own.top && last.bottom <= own.bottom
        }
      })
      console.log(size.width, size.height, JSON.stringify(found))
      expect(found.top).toBeGreaterThanOrEqual(titleRow)
      expect(found.height).toBeLessThanOrEqual(278)
      expect(found.wider).toBe(0)
      expect(found.past).toBeLessThanOrEqual(0)
      expect(found.lastShown).toBe(true)
      await box().fill('')
    }
    await resize(sizes[0])
  }

  test('the menu fits a new chat and a saved one, and the text of a picked prompt reaches the model', async () => {
    await measure()

    await box().pressSequentially('/sixty')
    await expect(option('sixty')).toBeVisible()
    await box().press('Enter')
    await expect(box()).toHaveValue('/sixty ')
    await box().pressSequentially('now')
    await box().press('Enter')

    await expect(box()).toHaveAttribute('placeholder', 'Reply…')
    // The message as typed, under the prompt's text as its file has it.
    const block = `<prompt name="/sixty">\n${sixty.join('\n')}\n</prompt>`
    await expect
      .poll(async () => (await requests()).at(-1)?.messages.at(-1)?.content, { timeout: 20_000 })
      .toBe(
        `The message below names saved prompts with a slash. Follow each one where it is named:\n\n${block}\n\n/sixty now`
      )
    await expect(page.getByRole('button', { name: 'Copy answer' })).toHaveCount(1, { timeout: 20_000 })

    await measure()

    // The editor of the sent message marks the name, its layer in place too.
    await page.getByRole('button', { name: 'Edit message' }).click()
    const editor = page.getByRole('textbox', { name: 'Edit message' })
    await expect(editor).toHaveValue('/sixty now')
    await expect(layerOf(editor).locator('span')).toHaveText(['/sixty'])
    expect(await placing(layerOf(editor))).toEqual(await placing(editor))
    await editor.press('Escape')
    await expect(editor).toHaveCount(0)
  })

  test('a sent name shows the text of its moment', async () => {
    await box().pressSequentially('read /sixty')
    await expect(option('sixty')).toBeVisible()
    await box().press('Enter')
    await expect(box()).toHaveValue('read /sixty ')
    await box().press('Enter')
    await expect(page.getByRole('button', { name: 'Copy answer' })).toHaveCount(2, { timeout: 20_000 })

    await writeFile(join(folder(), 'sixty.md'), '---\ndescription: x\n---\nAnother text\n')
    await rm(join(folder(), 'sixty.md'))

    const name = page.getByRole('button', { name: "/sixty, show the prompt's text" }).last()
    const dialog = page.getByRole('dialog', { name: '/sixty' })
    const text = dialog.getByText('line 60')
    for (const size of sizes) {
      await resize(size)
      await name.click()
      await expect(text).toHaveText(sixty.join('\n'), { useInnerText: true })
      await expect(text).toBeFocused()
      const box = (): Promise<Record<string, number>> =>
        dialog.evaluate((e) => {
          const r = e.getBoundingClientRect()
          return {
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
            windowWidth: innerWidth,
            windowHeight: innerHeight
          }
        })
      // Polled: it grows into place.
      let last = ''
      await expect
        .poll(async () => {
          const now = JSON.stringify(await box())
          const still = now === last
          last = now
          return still
        })
        .toBe(true)
      const found = await box()
      console.log('sent name pop-up', size.width, size.height, JSON.stringify(found))
      expect(found.left).toBeGreaterThanOrEqual(0)
      expect(found.top).toBeGreaterThanOrEqual(0)
      expect(found.right).toBeLessThanOrEqual(found.windowWidth)
      expect(found.bottom).toBeLessThanOrEqual(found.windowHeight)
      expect(found.height).toBeLessThanOrEqual(360.5)
      expect(found.width).toBeLessThanOrEqual(found.windowWidth - 24)

      await page.keyboard.press('End')
      await expect
        .poll(() => text.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop))
        .toBeLessThan(1)
      expect(await text.evaluate((e) => e.scrollTop)).toBeGreaterThan(0)

      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(name).toBeFocused()
    }
    await resize(sizes[0])
  })

  test('a sent message is edited in its bubble, with its menu whole beside it', async () => {
    const long = Array.from({ length: 40 }, (_, i) => `long line ${i + 1}`).join('\n')
    // A long message on both sides of the short one, so that the chat scrolls both ways around it.
    await ask(long, 3)
    await ask('short one', 4)
    await ask(long, 5)
    const scroller = page.getByRole('log', { name: 'Conversation' })
    // Then a message with a file and a quote.
    await page
      .locator('input[type="file"]')
      .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('alpha beta') })
    await expect(page.getByRole('status', { name: 'Uploading notes.txt' })).toHaveCount(0, {
      timeout: 20_000
    })
    await scroller.getByText('Hello from the fake model.', { exact: true }).last().selectText()
    await page.getByRole('button', { name: 'Quote' }).click()
    await page.getByRole('textbox', { name: 'Reply to this quote' }).fill('Explain this')
    await page.getByRole('textbox', { name: 'Reply to this quote' }).press('Enter')
    await ask('summarise', 6)

    const edits = page.getByRole('button', { name: 'Edit message' })
    const editor = page.getByRole('textbox', { name: 'Edit message' })
    const bubble = editor.locator('../..')

    type Rect = Record<'left' | 'top' | 'right' | 'bottom' | 'width' | 'height', number>
    const rect = (locator: Locator): Promise<Rect> =>
      locator.evaluate((e) => {
        const { left, top, right, bottom, width, height } = e.getBoundingClientRect()
        return { left, top, right, bottom, width, height }
      })
    const viewBottom = async (): Promise<number> => (await rect(scroller)).bottom
    /** Where the last line of the editor's text is, from the layer drawn while the menu is open. */
    const caretLine = (): Promise<{ top: number; bottom: number }> =>
      editor.evaluate((e) => {
        const text = e.previousElementSibling!.firstChild!
        const range = document.createRange()
        const end = (e as HTMLTextAreaElement).value.length
        range.setStart(text, end - 1)
        range.setEnd(text, end)
        const { top, bottom } = range.getBoundingClientRect()
        return { top, bottom }
      })
    /** Scrolls until that edge of the bubble is there. */
    const bubbleAt = (edge: 'top' | 'bottom', at: number): Promise<void> =>
      expect
        .poll(async () => {
          const by = (await rect(bubble))[edge] - at
          await scroller.evaluate((e, px) => (e.scrollTop += px), by)
          return Math.abs((await rect(bubble))[edge] - at)
        })
        .toBeLessThanOrEqual(1)
    /** How far the menu is from its place beside the bubble; polled, since it follows it once a frame. */
    const off = async (side: 'above' | 'below'): Promise<number> => {
      const [own, field] = [await rect(menu()), await rect(bubble)]
      const gap = side === 'above' ? field.top - own.bottom : own.top - field.bottom
      return Math.max(Math.abs(gap - 8), Math.abs(own.right - field.right), Math.abs(own.width - 360))
    }
    const log = async (what: string, boxes: unknown): Promise<void> => {
      const size = await page.evaluate(() => `${innerWidth}x${innerHeight}`)
      console.log('editor', what, size, JSON.stringify(boxes))
    }
    const logMenu = async (what: string): Promise<void> =>
      log(what, { menu: await rect(menu()), bubble: await rect(bubble), viewBottom: await viewBottom() })
    /** The menu stays under the title row, over the message box and off the caret's line. */
    const expectClear = async (line: () => Promise<{ top: number; bottom: number }>): Promise<void> => {
      await expect(menu()).toBeVisible()
      await expect
        .poll(async () => {
          const [own, caret, bottom] = [await rect(menu()), await line(), await viewBottom()]
          const offLine = own.bottom <= caret.top + 1 || own.top >= caret.bottom - 1
          return own.top >= titleRow - 1 && own.bottom <= bottom - 8 + 1 && offLine
        })
        .toBe(true)
    }
    const erase = async (): Promise<void> => {
      await editor.press('Escape')
      await expect(menu()).toHaveCount(0)
      await editor.press('Backspace')
      await editor.press('Backspace')
      await expect(editor).toHaveValue('short one')
    }

    /** Opening and cancelling move neither the bubble nor what comes after it. */
    async function staysPut(what: string, index: number): Promise<void> {
      const edit = edits.nth(index)
      await edit.scrollIntoViewIfNeeded()
      const key = await edit.evaluate((e) => e.closest('[data-entry]')!.getAttribute('data-entry'))
      const entry = page.locator(`[data-entry="${key}"]`)
      const next = entry.locator('xpath=following-sibling::*[1]')
      const sent = entry.locator('[data-find]')
      const last = index === -1
      const places = async (box: Locator): Promise<number[]> => {
        const { left, top, width, height } = await rect(box)
        // The last message has its answer after it, which moves with the fade's entry: the bubble alone.
        return [left, top, width, height, ...(last ? [] : [(await rect(next)).top])]
      }
      const before = await places(sent)
      const moved = async (box: Locator): Promise<number> =>
        Math.max(...(await places(box)).map((value, i) => Math.abs(value - before[i])))

      await edit.click()
      await expect(editor).toBeFocused()
      await expect.poll(() => moved(bubble)).toBeLessThanOrEqual(1)
      const during = await places(bubble)
      await editor.press('Escape')
      await expect(editor).toHaveCount(0)
      await expect.poll(() => moved(sent)).toBeLessThanOrEqual(1)
      await expect(entry.getByRole('button', { name: 'Edit message' })).toBeFocused()
      await log(`${what} [left, top, width, height, next top]`, {
        before,
        during,
        after: await places(sent)
      })
    }

    for (const size of sizes) {
      await resize(size)

      await staysPut('short', -3)
      await staysPut('40 lines', -2)
      await staysPut('file and quote', -1)

      await edits.nth(-3).click()
      await expect(editor).toHaveValue('short one')

      // The bubble is just as wide as its text: the layer, cut in pieces at the names, still has it on one line.
      await editor.fill('read /summary, then /rezumă and stop')
      await expect(layerOf(editor).locator('span')).toHaveCount(2)
      expect(await placing(layerOf(editor))).toEqual(await placing(editor))
      await editor.fill('short one')

      await bubbleAt('top', 340)
      await editor.pressSequentially(' /')
      await expect(menu()).toBeVisible()
      await expect.poll(() => off('above')).toBeLessThanOrEqual(1)
      expect((await rect(menu())).top).toBeGreaterThanOrEqual(titleRow)
      await logMenu('menu, top at 340')
      await scroller.evaluate((e) => (e.scrollTop += 60))
      await expect.poll(async () => (await rect(bubble)).top).toBeLessThanOrEqual(281)
      // The line is the only one of the text box.
      await expectClear(() => rect(editor))
      await logMenu('menu, scrolled by 60')
      await erase()

      await bubbleAt('bottom', await viewBottom())
      await editor.pressSequentially(' /')
      await expect(menu()).toBeVisible()
      await expect.poll(() => off('above')).toBeLessThanOrEqual(1)
      await expect.poll(async () => (await rect(menu())).height).toBeGreaterThanOrEqual(277)
      await logMenu('menu, bottom at the message box')
      await erase()

      await bubbleAt('top', 60)
      await editor.pressSequentially(' /')
      await expect(menu()).toBeVisible()
      await expect.poll(() => off('below')).toBeLessThanOrEqual(1)
      expect((await rect(menu())).bottom).toBeLessThanOrEqual((await viewBottom()) - 8 + 1)
      // Nothing cuts the menu off or covers it.
      const covered = await menu().evaluate((e) => {
        const own = e.getBoundingClientRect()
        const inView = [...e.querySelectorAll('[role="option"]')]
          .map((row) => row.getBoundingClientRect())
          .filter((row) => row.top >= own.top && row.bottom <= own.bottom)
        return [inView[0], inView[inView.length - 1]].map(
          (row) => !e.contains(document.elementFromPoint(row.left + row.width / 2, row.top + row.height / 2))
        )
      })
      expect(covered).toEqual([false, false])
      await logMenu('menu, top at 60')

      await editor.pressSequentially('sum')
      await editor.press('Enter')
      await expect(editor).toHaveValue('short one /summary ')
      await expect(menu()).toHaveCount(0)
      await editor.press('Control+z')
      await expect(editor).toHaveValue('short one /sum')
      await expect(menu()).toBeVisible()
      await editor.press('Escape')
      await expect(menu()).toHaveCount(0)
      await editor.press('Escape')
      await expect(editor).toHaveCount(0)
      await expect(scroller.getByText('short one', { exact: true })).toBeAttached()

      // Taller than the view: typing brings the chat to the caret, and the menu stays with it.
      await edits.nth(-2).click()
      await expect(editor).toHaveValue(long)
      await editor.pressSequentially(' /')
      await expectClear(caretLine)
      await logMenu('menu, 40 lines')
      const view = await rect(scroller)
      await page.mouse.move(view.left + 20, view.top + 60)
      await page.mouse.wheel(0, -120)
      await expect(menu()).toHaveCount(0)
      await expect(editor).toHaveValue(`${long} /`)
      await expect(editor).toBeFocused()
      await editor.pressSequentially('s')
      await expectClear(caretLine)
      await editor.press('PageUp')
      await expect(menu()).toHaveCount(0)
      await editor.press('Escape')
      await expect(editor).toHaveCount(0)
    }
    await resize(sizes[0])
  })

  const row = (): Locator => page.getByRole('button', { name: /^Persona: / })
  const modelButton = (): Locator => page.getByRole('button', { name: /^Model: / })
  const modelMenu = (): Locator => page.getByRole('dialog', { name: 'Models service' })
  const submenu = (): Locator => page.getByRole('menu')
  const gone = (): Locator => page.getByText(/^Persona not found: /)
  const persona = (name: string, text: string): Promise<void> =>
    writeFile(join(folder(), `${name}.md`), `---\npersona: true\n---\n${text}\n`)
  /** What the window hears when Windows activates it; the test window is never activated. */
  const windowFocused = (): Promise<void> =>
    page.evaluate(() => void window.dispatchEvent(new Event('focus')))

  interface Request {
    max_tokens?: number
    messages: { role: string; content: unknown }[]
  }

  /** The answer requests the fake model server saw; title requests set max_tokens, answers don't. */
  async function requests(): Promise<Request[]> {
    const log = await readFile(join(workDir, 'requests.jsonl'), 'utf8').catch(() => '')
    return log
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Request)
      .filter((body) => body.max_tokens === undefined)
  }

  /** Sends text and gives the request the answer was asked with, once the answer is whole. */
  async function ask(text: string, answers: number): Promise<string> {
    const before = (await requests()).length
    await box().fill(text)
    await box().press('Enter')
    await expect.poll(async () => (await requests()).length, { timeout: 20_000 }).toBeGreaterThan(before)
    await expect(page.getByRole('button', { name: 'Copy answer' })).toHaveCount(answers, { timeout: 20_000 })
    return JSON.stringify((await requests()).at(-1))
  }

  async function choose(from: string, name: string): Promise<void> {
    await modelButton().click()
    await page.getByRole('button', { name: `Persona: ${from}` }).click()
    await page.getByRole('menuitemradio', { name, exact: true }).click()
    await expect(page.getByRole('button', { name: `Persona: ${name}` })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(submenu()).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(modelMenu()).toHaveCount(0)
  }

  test('a persona goes from the menu to the answer, through a rename and until its file goes', async () => {
    await persona('tutor', 'Answer as a patient tutor.')
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
    await expect(box()).toHaveAttribute('placeholder', 'Ask anything…')

    await choose('None', 'tutor')
    expect(await ask('first', 1)).toContain('Answer as a patient tutor.')

    await page.getByRole('button', { name: 'Settings' }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await settings.getByRole('button', { name: 'Prompts', exact: true }).click()
    await settings.getByRole('button', { name: /^tutor/ }).click()
    await settings.getByRole('textbox', { name: 'Name' }).fill('teacher')
    await settings.getByRole('button', { name: 'Save' }).click()
    await expect(settings.getByRole('button', { name: /^teacher/ })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(settings).toHaveCount(0)

    expect(await ask('second', 2)).toContain('Answer as a patient tutor.')
    await expect(gone()).toHaveCount(0)

    await rm(join(folder(), 'teacher.md'))
    await windowFocused()
    await expect(page.getByText('Persona not found: teacher')).toBeVisible()

    await page.getByRole('button', { name: 'Remove the persona from this chat' }).click()
    await expect(gone()).toHaveCount(0)
    await expect(box()).toBeFocused()

    expect(await ask('third', 3)).not.toContain('Answer as a patient tutor.')
  })

  test('many personas and a long name fit, at the usual size and the smallest', async () => {
    const long = 'regulatory-compliance-review-for-housing'
    for (let i = 1; i <= 12; i++) await persona(`persona-${String(i).padStart(2, '0')}`, 'Be brief.')
    await persona(long, 'Be brief.')
    await windowFocused()
    await choose('None', long)

    for (const size of sizes) {
      await resize(size)
      await modelButton().click()
      await expect(row()).toHaveAccessibleName(`Persona: ${long}`)
      // By keyboard: Enter opens the submenu.
      await row().focus()
      await row().press('Enter')
      await expect(submenu().getByRole('menuitemradio')).toHaveCount(14)
      const manage = submenu().getByRole('menuitem', { name: 'Manage personas…' })
      await expect(manage).toBeInViewport({ ratio: 0.99 })
      // Polled: the menus grow into place.
      await expect
        .poll(() => submenu().evaluate((e) => e.getBoundingClientRect().width))
        .toBeGreaterThanOrEqual(207.5)
      const inside = (box: Element): object => {
        const r = box.getBoundingClientRect()
        return {
          left: Math.round(r.left),
          top: Math.round(r.top),
          right: Math.round(r.right),
          bottom: Math.round(r.bottom),
          inWindow: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
          // Manage personas… is reached without scrolling the menu itself.
          scrolls: box.scrollHeight - box.clientHeight,
          wider: box.scrollWidth - box.clientWidth
        }
      }
      const found = {
        window: await page.evaluate(() => [innerWidth, innerHeight]),
        menu: await modelMenu().evaluate(inside),
        submenu: await submenu().evaluate(inside),
        names: await submenu()
          .getByRole('group')
          .evaluate((e) => ({ height: e.clientHeight, content: e.scrollHeight })),
        row: await row().evaluate((e) => {
          const [label, value] = [...e.children].map((child) => child.getBoundingClientRect())
          return { height: e.clientHeight, label: Math.round(label.width), value: Math.round(value.width) }
        })
      }
      console.log('persona menu', JSON.stringify(found))
      expect(found.menu).toMatchObject({ inWindow: true, wider: 0 })
      expect(found.submenu).toMatchObject({ inWindow: true, scrolls: 0, wider: 0 })
      expect(found.names.height).toBeLessThanOrEqual(224)

      // Escape closes the submenu alone.
      await page.keyboard.press('Escape')
      await expect(submenu()).toHaveCount(0)
      await expect(modelMenu()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(modelMenu()).toHaveCount(0)
    }

    const meter = page.getByRole('button', { name: /^Context: / })
    const boxes = async (): Promise<Record<string, unknown>> => {
      const [model, context] = await Promise.all([modelButton().boundingBox(), meter.boundingBox()])
      return { model, context }
    }
    const whole: Record<string, unknown>[] = []
    for (const size of sizes) {
      await resize(size)
      await expect(meter).toBeInViewport({ ratio: 0.99 })
      // Polled: the column eases to its width.
      let last = ''
      await expect
        .poll(async () => {
          const now = JSON.stringify(await boxes())
          const still = now === last
          last = now
          return still
        })
        .toBe(true)
      whole.push(await boxes())
    }

    await rm(join(folder(), `${long}.md`))
    await windowFocused()
    const line = page.getByText(`Persona not found: ${long}`)
    for (const [i, size] of sizes.entries()) {
      await resize(size)
      await expect(line).toBeVisible()
      await expect.poll(boxes).toEqual(whole[i])
      await expect(modelButton()).toBeInViewport({ ratio: 0.99 })
      const remove = page.getByRole('button', { name: 'Remove the persona from this chat' })
      await expect(remove).toBeInViewport({ ratio: 0.99 })
      const [text, button, model] = await Promise.all([
        line.evaluate((e) => ({ width: e.clientWidth, content: e.scrollWidth })),
        remove.boundingBox(),
        modelButton().boundingBox()
      ])
      console.log('persona gone', size.width, JSON.stringify({ text, remove: button, ...whole[i] }))
      expect(button!.x + button!.width).toBeLessThanOrEqual(model!.x)
    }
    await resize(sizes[0])
  })
})
