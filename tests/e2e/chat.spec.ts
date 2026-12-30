import { execFile } from 'child_process'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import {
  _electron as electron,
  expect,
  test,
  type ConsoleMessage,
  type ElectronApplication,
  type Locator,
  type Page
} from '@playwright/test'
import { ggufHeader } from './ggufHeader'
import { minimalPdf, scannedPdf } from './pdfFixture'
import { solidPng } from './pngFixture'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

const run = promisify(execFile)

// Sixty words, one chunk each 100 ms apart: about six seconds of answer to hide the window and reload the page in.
const words = Array.from({ length: 60 }, (_, i) => `w${i + 1}`)
const answer = words.join(' ')

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string
let workDir: string
let searchServer: Server
let searchOrigin: string
/** What the fake Brave saw: each search's key header and query. */
const searches: { token: string; q: string }[] = []

type PageWithApi = { api: { core: { getState(): Promise<{ status: string }> } } }

/** The real core.exe is started by the app; only llama-server is replaced, by the fake server from core/testdata. */
test.beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), 'openvatra-e2e-chat-'))
  const fakeServer = join(workDir, 'fake-server.exe')
  await run('go', ['build', '-C', 'core', '-o', fakeServer, './testdata/fake-server'])
  const modelsDir = join(workDir, 'models')
  await mkdir(modelsDir)
  // A template that mentions enable_thinking makes it a model with a Thinking switch.
  await writeFile(
    join(modelsDir, 'tiny.gguf'),
    ggufHeader('llama', undefined, {
      chatTemplate: '{% if enable_thinking is false %}{% endif %}<think>'
    })
  )

  // A projector next to it makes core list tiny with vision (the fake server ignores --mmproj).
  await writeFile(join(modelsDir, 'mmproj-tiny.gguf'), 'projector')

  // A fake Brave Search (and the pages it lists), so the search test needs no internet.
  searchServer = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (url.pathname === '/res/v1/web/search') {
      searches.push({
        token: String(request.headers['x-subscription-token'] ?? ''),
        q: url.searchParams.get('q') ?? ''
      })
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(
        JSON.stringify({
          web: {
            results: [
              { title: 'Alpha page', url: `${searchOrigin}/alpha`, description: 'alpha snippet' },
              { title: 'Beta page', url: `${searchOrigin}/beta`, description: 'beta snippet' }
            ]
          }
        })
      )
    } else if (url.pathname === '/alpha') {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      // The second paragraph is what the fake model says, so keywords alone link its answer to the page.
      response.end(
        `<html><head><title>Alpha page</title></head><body><p>alpha page body</p><p>${answer}</p></body></html>`
      )
    } else {
      response.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => searchServer.listen(0, '127.0.0.1', resolve))
  searchOrigin = `http://127.0.0.1:${(searchServer.address() as AddressInfo).port}`

  userDataDir = await createUserDataDir()

  await launch(() => seedCoreModels(userDataDir, { llamaServerPath: fakeServer, modelsDir }))
})

/** Starts the app on this test's profile and waits for core; `beforeReady` runs once the window is up. */
async function launch(beforeReady: () => Promise<void> = async () => {}): Promise<void> {
  app = await electron.launch({
    args: appArgs(userDataDir),
    env: {
      ...process.env,
      OPENVATRA_E2E: '1',
      OPENVATRA_TEST_SEARCH: searchOrigin,
      // The side panel refuses this PC's addresses; here the search server stands for a public site.
      OPENVATRA_TEST_SITES: `127.0.0.1=${new URL(searchOrigin).host}`,
      FAKE_SERVER_REPLY: answer,
      FAKE_SERVER_TOKEN_DELAY: '100ms',
      FAKE_SERVER_REQUEST_LOG: join(workDir, 'requests.jsonl')
    }
  })
  mainWindow = await app.firstWindow()
  await beforeReady()
  // Core starts detached and can take several seconds on a busy CI runner; wait for it like models.spec does.
  await expect
    .poll(
      () =>
        mainWindow.evaluate(
          async () => (await (window as unknown as PageWithApi).api.core.getState()).status
        ),
      { timeout: 20_000 }
    )
    .toBe('ready')
}

test.afterAll(async () => {
  await app.close().catch(() => undefined)
  await new Promise((resolve) => searchServer.close(resolve))
  await removeUserDataDir(userDataDir)
  await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

interface Body {
  max_tokens?: number
  messages: { role: string; content: unknown }[]
  chat_template_kwargs?: { enable_thinking?: boolean }
}
const lastText = (body: Body): string => {
  const content = body.messages[body.messages.length - 1]?.content
  return typeof content === 'string' ? content : JSON.stringify(content)
}
/** The answer requests the fake model server saw, in order. */
const sent = async (): Promise<Body[]> => {
  const log = await readFile(join(workDir, 'requests.jsonl'), 'utf8').catch(() => '')
  // Title requests set max_tokens; the answers do not.
  return log
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Body)
    .filter((body) => body.max_tokens === undefined)
}

async function savedRoute(): Promise<string> {
  const text = await readFile(join(userDataDir, 'settings.json'), 'utf8').catch(() => '{}')
  return (JSON.parse(text) as { lastRoute?: string }).lastRoute ?? ''
}

test('an answer keeps streaming through a hidden window and a reloaded page', async () => {
  const message = mainWindow.getByRole('textbox', { name: 'Message' })
  await message.fill('Hello')
  await message.press('Enter')

  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  await expect(conversation.getByText('Hello', { exact: true })).toBeVisible()
  await expect(conversation).toContainText(/\bw5\b/)
  await expect.poll(savedRoute).toMatch(/^chat\//)

  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].close())
  await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].showInactive())
  await mainWindow.reload()

  // The same chat opens, and its answer arrives whole: what the partial held plus the deltas after it, once each.
  await expect(mainWindow.getByRole('textbox', { name: 'Message' })).toHaveAttribute('placeholder', 'Reply…')
  const reloaded = mainWindow.getByRole('log', { name: 'Conversation' })
  await expect(reloaded.getByText(answer, { exact: true })).toHaveCount(1, { timeout: 20_000 })
  await expect(reloaded.getByRole('button', { name: 'Copy answer' })).toHaveCount(1)
})

test('the view stays at the end of a fast answer until the reader scrolls up', async () => {
  // Grows the conversation in bursts between frames, as a fast answer does; the fake server's sixty words don't scroll.
  const grow = (scrollUp: boolean): Promise<{ toEnd: number; moved: number }> =>
    mainWindow.evaluate(async (up) => {
      const log = document.querySelector('[role="log"]')!
      const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
      const filler = document.createElement('div')
      log.querySelector('[data-entry]')!.parentElement!.append(filler)
      filler.style.height = '3000px'
      await pause(200)
      if (up) log.scrollTop -= 30
      await pause(200)
      const top = log.scrollTop
      for (let i = 1; i <= 60; i++) {
        filler.style.height = `${3000 + i * 120}px`
        await pause(7)
      }
      await pause(200)
      const result = {
        toEnd: log.scrollHeight - log.scrollTop - log.clientHeight,
        moved: log.scrollTop - top
      }
      filler.remove()
      await pause(200)
      return result
    }, scrollUp)

  expect((await grow(false)).toEnd).toBeLessThanOrEqual(1)
  expect((await grow(true)).moved).toBe(0)
})

test('a zoom keeps what is read in its place, and the end at the end', async () => {
  const ratio = (): Promise<number> => mainWindow.evaluate(() => devicePixelRatio)
  const unzoomed = await ratio()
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
  /** The paragraph at the top of the view, how far it starts from there, and how far away the end is. */
  const place = (): Promise<{ at: number; from: number; toEnd: number }> =>
    mainWindow.evaluate(async () => {
      // Longer than the scrolling has to rest, and than the place is corrected.
      await new Promise((resolve) => setTimeout(resolve, 300))
      const log = document.querySelector('[role="log"]')!
      const view = log.getBoundingClientRect()
      const all = Array.from(log.querySelectorAll('[data-filler] p'), (p) => p.getBoundingClientRect())
      const at = all.findIndex(({ bottom }) => bottom > view.top + 1)
      return {
        at,
        from: (all[at]?.top ?? NaN) - view.top,
        toEnd: log.scrollHeight - log.scrollTop - log.clientHeight
      }
    })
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
    await new Promise((resolve) => setTimeout(resolve, 200))
    log.scrollTop = log.scrollHeight
  })

  expect((await place()).toEnd).toBeLessThanOrEqual(1)
  const steps = [1.1, 1.25, 1.5, 1.75, 2]
  for (const factor of steps) await zoom('=', factor)
  expect((await place()).toEnd).toBeLessThanOrEqual(1)
  await zoom('0', 1)
  expect((await place()).toEnd).toBeLessThanOrEqual(1)

  await mainWindow.evaluate(() => {
    const view = document.querySelector('[role="log"]')!
    view.scrollTop += view.querySelectorAll('[data-filler] p')[40].getBoundingClientRect().top - 200
  })
  const before = await place()
  // What is read is drawn anew, as an answer is when it is done.
  await mainWindow.evaluate(() => {
    for (const p of document.querySelectorAll('[data-filler] p')) p.replaceWith(p.cloneNode(true))
  })
  expect(await place()).toEqual(before)
  for (const factor of steps) await zoom('=', factor)
  expect((await place()).at).toBe(before.at)
  await zoom('0', 1)
  const after = await place()
  expect(after.at).toBe(before.at)
  expect(Math.abs(after.from - before.from)).toBeLessThanOrEqual(2)

  await mainWindow.evaluate(() => document.querySelector('[data-filler]')?.remove())
})

test('a chat keeps its model-made title across a restart and opens from the sidebar', async () => {
  // The fake server answers the title call with its reply's first words.
  const row = (page: Page): Locator =>
    page.getByRole('list', { name: 'Chats' }).getByRole('button', { name: /^w1 w2/ })
  await expect(row(mainWindow)).toBeVisible({ timeout: 20_000 })
  const title = (await row(mainWindow).getAttribute('title')) ?? ''
  expect(title).not.toBe('Hello')

  await app.close()
  await launch()

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await expect(mainWindow.getByRole('textbox', { name: 'Message' })).toHaveAttribute(
    'placeholder',
    'Ask anything…'
  )
  await row(mainWindow).click()

  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  await expect(conversation.getByText('Hello', { exact: true })).toBeVisible()
  await expect(conversation.getByText(answer, { exact: true })).toHaveCount(1)
  await expect(mainWindow.getByRole('heading', { level: 1 })).toHaveText(title)
})

test('Copy puts the answer on the clipboard, and deleting the open chat opens a new one', async () => {
  // navigator.clipboard refuses a page without focus; emulate it rather than focus the window, which would take
  // the developer's focus.
  const cdp = await mainWindow.context().newCDPSession(mainWindow)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const heading = mainWindow.getByRole('heading', { level: 1 })
  const title = (await heading.textContent()) ?? ''
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  await conversation.getByRole('button', { name: 'Copy answer' }).click()
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(answer)

  const chats = mainWindow.getByRole('list', { name: 'Chats' })
  await chats.getByRole('button', { name: `Actions for ${title}` }).click()
  await mainWindow.getByRole('menuitem', { name: 'Delete' }).click()
  await mainWindow.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()

  await expect(mainWindow.getByRole('textbox', { name: 'Message' })).toHaveAttribute(
    'placeholder',
    'Ask anything…'
  )
  await expect(chats.getByTitle(title, { exact: true })).toHaveCount(0)
  await expect(mainWindow.getByRole('textbox', { name: 'Message' })).toBeFocused()
})

test('Rewind removes the second turn and puts its text in the message box in place of the draft', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const copies = conversation.getByRole('button', { name: 'Copy answer' })

  await box.fill('First')
  await box.press('Enter')
  await expect(copies).toHaveCount(1, { timeout: 20_000 })
  // An input sent while the first run still finishes (its title step) queues into it: wait until the run is over.
  await expect(conversation.getByRole('button', { name: 'Rewind message' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
    { timeout: 20_000 }
  )
  await box.fill('Second')
  await box.press('Enter')
  await expect(copies).toHaveCount(2, { timeout: 20_000 })

  await box.fill('half typed')
  await conversation.getByRole('button', { name: 'Rewind message' }).nth(1).click()

  await expect(conversation.getByText('Second', { exact: true })).toHaveCount(0)
  await expect(copies).toHaveCount(1)
  await expect(conversation.getByText('First', { exact: true })).toBeVisible()
  await expect(box).toHaveValue('Second')
  await expect(box).toBeFocused()
})

test('messages can be selected, the text around them cannot', async () => {
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const selected = (): Promise<string> =>
    mainWindow.evaluate(() => document.getSelection()?.toString().trim() ?? '')

  await conversation.getByText('First', { exact: true }).dblclick()
  expect(await selected()).toBe('First')
  await conversation.getByText(answer, { exact: true }).dblclick()
  expect(await selected()).toMatch(/^w\d+$/)
  await mainWindow.evaluate(() => document.getSelection()?.removeAllRanges())
  await conversation.getByRole('time').first().dblclick()
  expect(await selected()).toBe('')
})

test('an exported chat can be shown in its folder, also over Settings', async () => {
  const cdp = await mainWindow.context().newCDPSession(mainWindow)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const file = join(workDir, 'a-private-trip.md')
  await app.evaluate(
    ({ app, dialog }, { filePath, documents }) => {
      // An e2e run's home folder is its profile, which has no Documents.
      app.setPath('documents', documents)
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath })) as typeof dialog.showSaveDialog
    },
    { filePath: file, documents: workDir }
  )
  const title = (await mainWindow.getByRole('heading', { level: 1 }).textContent()) ?? ''
  await mainWindow
    .getByRole('list', { name: 'Chats' })
    .getByRole('button', { name: `Actions for ${title}` })
    .click()
  await mainWindow.getByRole('menuitem', { name: 'Export…' }).click()

  const messages = mainWindow.getByRole('status', { name: 'Messages' })
  // Under the mouse it waits, however long Settings takes to open.
  await messages.getByText('Chat saved').hover()
  expect(await readFile(file, 'utf8')).toContain('First')
  await mainWindow.keyboard.press('Control+,')
  const settings = mainWindow.getByRole('dialog', { name: 'Settings' })
  await expect(settings).toBeVisible()
  await mainWindow.keyboard.press('F6')
  await expect(messages.getByRole('button', { name: 'Show in folder' })).toBeFocused()
  await mainWindow.keyboard.press('Enter')

  await expect(messages.getByText('Chat saved')).toHaveCount(0)
  await expect(settings).toBeVisible()
  const log = (): Promise<string> => readFile(join(userDataDir, 'logs', 'main.log'), 'utf8')
  await expect.poll(log).toContain('skipped in tests: show the export')
  expect(await log()).not.toContain('a-private-trip')

  await mainWindow.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
})

test("a message's actions fade in under the pointer, and a key press outlines nothing that scrolls", async () => {
  const cdp = await mainWindow.context().newCDPSession(mainWindow)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })

  for (const name of ['Copy message', 'Copy answer']) {
    const copy = conversation.getByRole('button', { name }).last()
    const row = copy.locator('..')
    const message = conversation
      .locator('[data-entry]')
      .filter({ has: mainWindow.getByRole('button', { name }) })
      .last()
    await mainWindow.mouse.move(0, 0)
    await expect(row).toHaveCSS('opacity', '0')
    const before = await message.boundingBox()
    await message.hover()
    await expect(row).toHaveCSS('opacity', '1')
    expect(await message.boundingBox()).toEqual(before)
    // By keyboard they show without the pointer.
    await mainWindow.mouse.move(0, 0)
    await expect(row).toHaveCSS('opacity', '0')
    await mainWindow.keyboard.press('Shift')
    await copy.focus()
    await expect(row).toHaveCSS('opacity', '1')
    await copy.blur()
  }

  const outlined = (): Promise<string[]> =>
    mainWindow.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('div, ul, nav, pre'), (element) => ({
        element,
        overflow: getComputedStyle(element).overflowY
      }))
        .filter(({ overflow }) => overflow === 'auto' || overflow === 'scroll')
        .map(({ element: scroller }) => {
          scroller.tabIndex = 0
          scroller.focus()
          const { outlineColor, outlineStyle } = getComputedStyle(scroller)
          const seen = outlineStyle !== 'none' && outlineColor !== 'rgba(0, 0, 0, 0)'
          return `${scroller.matches(':focus-visible')} ${seen}`
        })
    )
  await mainWindow.keyboard.press('Shift')
  const inChat = await outlined()
  expect(inChat.length).toBeGreaterThan(1)
  expect(new Set(inChat)).toEqual(new Set(['true false']))
  await mainWindow.keyboard.press('Control+,')
  await expect(mainWindow.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  expect(new Set(await outlined())).not.toContain('true true')
  await mainWindow.keyboard.press('Escape')
  // Faded out: the next test compares pixels.
  await expect(mainWindow.getByRole('dialog')).toHaveCount(0)
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false })
})

test('Ctrl+A outside a text box selects the messages and nothing else', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  // Chromium paints a selected text box without its text being part of the selection, so compare its pixels too.
  const pixels = async (): Promise<number[]> => {
    const png = (await box.screenshot()).toString('base64')
    return app.evaluate(
      ({ nativeImage }, data) => [
        ...nativeImage.createFromDataURL(`data:image/png;base64,${data}`).toBitmap()
      ],
      png
    )
  }

  for (const draft of ['', 'half typed']) {
    await box.fill(draft)
    await box.blur()
    await mainWindow.mouse.move(0, 0)
    const before = await pixels()
    await mainWindow.keyboard.press('Control+A')

    const text = await mainWindow.evaluate(() => document.getSelection()?.toString() ?? '')
    expect(text.split(/\s+/).filter(Boolean)).toEqual(['First', ...words])
    const after = await pixels()
    expect(after).toHaveLength(before.length)
    // Two paints of the same thing can differ by a colour step or two; a highlight differs by far more.
    expect(after.filter((value, i) => Math.abs(value - before[i]) > 8)).toHaveLength(0)
    await mainWindow.evaluate(() => document.getSelection()?.removeAllRanges())
  }

  await box.press('Control+A')
  expect(
    await box.evaluate((element: HTMLTextAreaElement) =>
      element.value.slice(element.selectionStart, element.selectionEnd)
    )
  ).toBe('half typed')
})

test('Quote with a reply puts a card in the box, and sends it on its own', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const copies = conversation.getByRole('button', { name: 'Copy answer' })

  await box.fill('')
  await conversation.getByText(answer, { exact: true }).selectText()
  await mainWindow.getByRole('button', { name: 'Quote' }).click()
  await mainWindow.getByRole('textbox', { name: 'Reply to this quote' }).fill('Explain this')
  await mainWindow.getByRole('textbox', { name: 'Reply to this quote' }).press('Enter')

  const card = mainWindow.getByRole('group', { name: 'Quote' })
  await expect(card.locator('[title*="Explain this"]')).toHaveCount(1)
  await box.press('Enter')

  await expect(conversation.getByRole('button', { name: answer })).toBeVisible()
  await expect(conversation.getByText('Explain this', { exact: true })).toBeVisible()
  await expect(card).toHaveCount(0)
  await expect(copies).toHaveCount(2, { timeout: 20_000 })
})

test('Thinking off in the model menu reaches the model server with the next message', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const copies = conversation.getByRole('button', { name: 'Copy answer' })

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await expect(mainWindow.getByRole('textbox', { name: 'Message' })).toHaveAttribute(
    'placeholder',
    'Ask anything…'
  )
  await box.fill('first')
  await box.press('Enter')
  await expect(copies).toHaveCount(1, { timeout: 20_000 })
  // A message sent while the first run still finishes (its title step) queues into it: wait until it is over.
  await expect(conversation.getByRole('button', { name: 'Rewind message' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
    { timeout: 20_000 }
  )

  await mainWindow.getByRole('button', { name: /^Model:/ }).click()
  const menu = mainWindow.getByRole('dialog', { name: 'Models service' })
  await menu.getByRole('switch', { name: 'Thinking' }).click()
  await expect(menu.getByRole('switch', { name: 'Thinking' })).not.toBeChecked()
  await mainWindow.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)

  await box.fill('second')
  await box.press('Enter')
  await expect(copies).toHaveCount(2, { timeout: 20_000 })

  const bodies = await sent()
  const first = bodies.find((body) => lastText(body) === 'first')
  const second = bodies.find((body) => lastText(body) === 'second')
  expect(first).toBeDefined()
  expect(first?.chat_template_kwargs).toBeUndefined()
  expect(second?.chat_template_kwargs?.enable_thinking).toBe(false)
})

test('an attached text file reaches the model inside the message', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const copies = conversation.getByRole('button', { name: 'Copy answer' })

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await expect(mainWindow.getByRole('textbox', { name: 'Message' })).toHaveAttribute(
    'placeholder',
    'Ask anything…'
  )
  await mainWindow
    .locator('input[type="file"]')
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('alpha beta') })
  await expect(mainWindow.getByRole('list', { name: 'Attached files' }).getByText('notes.txt')).toBeVisible()
  await expect(mainWindow.getByRole('status', { name: 'Uploading notes.txt' })).toHaveCount(0, {
    timeout: 20_000
  })
  await box.fill('summarise')
  await box.press('Enter')
  await expect(copies).toHaveCount(1, { timeout: 20_000 })

  const bodies = await sent()
  expect(lastText(bodies[bodies.length - 1])).toContain(
    'File: notes.txt\n````\nalpha beta\n````\n\nsummarise'
  )
})

test('an attached PDF reaches the model as its text, read in a worker', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const copies = conversation.getByRole('button', { name: 'Copy answer' })
  const logs: string[] = []
  const collect = (message: ConsoleMessage): void => {
    logs.push(message.text())
  }
  mainWindow.on('console', collect)

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await expect(mainWindow.getByRole('textbox', { name: 'Message' })).toHaveAttribute(
    'placeholder',
    'Ask anything…'
  )
  await mainWindow.locator('input[type="file"]').setInputFiles({
    name: 'paper.pdf',
    mimeType: 'application/pdf',
    buffer: minimalPdf(['first page of the paper itself', 'second page of the paper itself'])
  })
  await expect(mainWindow.getByRole('status', { name: 'Uploading paper.pdf' })).toHaveCount(0, {
    timeout: 20_000
  })
  await box.fill('summarise')
  await box.press('Enter')
  await expect(copies).toHaveCount(1, { timeout: 20_000 })
  mainWindow.off('console', collect)

  const bodies = await sent()
  expect(lastText(bodies[bodies.length - 1])).toContain(
    'File: paper.pdf\n````\n--- Page 1 ---\nfirst page of the paper itself\n\n--- Page 2 ---\nsecond page of the paper itself\n````\n\nsummarise'
  )
  // pdf.js falls back to the main thread when its worker doesn't start, and says so.
  expect(logs.join('\n')).not.toContain('fake worker')
  expect(logs.join('\n')).not.toContain('Content Security Policy')
})

test('a scanned PDF reaches the model as text', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const copies = conversation.getByRole('button', { name: 'Copy answer' })
  const picture = await readFile(join(__dirname, '../../core/internal/ocr/testdata/page.jpg'))
  const logs: string[] = []
  const collect = (message: ConsoleMessage): void => {
    logs.push(message.text())
  }
  mainWindow.on('console', collect)

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await expect(box).toHaveAttribute('placeholder', 'Ask anything…')
  await mainWindow.locator('input[type="file"]').setInputFiles({
    name: 'scan.pdf',
    mimeType: 'application/pdf',
    buffer: scannedPdf(picture, 1240, 1754)
  })
  await expect(mainWindow.getByRole('status', { name: 'Uploading scan.pdf' })).toHaveCount(0, {
    timeout: 60_000
  })
  await box.fill('summarise the scan')
  await box.press('Enter')
  await expect(copies).toHaveCount(1, { timeout: 20_000 })
  mainWindow.off('console', collect)

  const bodies = await sent()
  const prompt = lastText(bodies[bodies.length - 1])
  expect(prompt).toContain('--- Page 1 ---')
  expect(prompt).toContain('boiler')
  expect(logs.join('\n')).not.toContain('fake worker')
  expect(logs.join('\n')).not.toContain('Content Security Policy')
})

test('a Russian scan reaches the model in Russian', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const picture = await readFile(join(__dirname, '../../core/internal/ocr/testdata/rus.jpg'))

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await expect(box).toHaveAttribute('placeholder', 'Ask anything…')
  await mainWindow.locator('input[type="file"]').setInputFiles({
    name: 'russian.pdf',
    mimeType: 'application/pdf',
    buffer: scannedPdf(picture, 1654, 2339)
  })
  await expect(mainWindow.getByRole('status', { name: 'Uploading russian.pdf' })).toHaveCount(0, {
    timeout: 60_000
  })
  await box.fill('summarise the scan')
  await box.press('Enter')
  await expect(conversation.getByRole('button', { name: 'Copy answer' })).toHaveCount(1, { timeout: 20_000 })

  const bodies = await sent()
  const prompt = lastText(bodies[bodies.length - 1])
  expect(prompt).toContain('Осмотр печи')
  expect(prompt).toContain('отопительного сезона')
})

test('an attached picture reaches the model as an image part, scaled and re-encoded', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const copies = conversation.getByRole('button', { name: 'Copy answer' })

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await expect(mainWindow.getByRole('textbox', { name: 'Message' })).toHaveAttribute(
    'placeholder',
    'Ask anything…'
  )
  await mainWindow.locator('input[type="file"]').setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: solidPng(2000, 1000, [200, 40, 40, 255])
  })
  await expect(mainWindow.getByRole('status', { name: 'Uploading photo.png' })).toHaveCount(0, {
    timeout: 20_000
  })
  await expect(mainWindow.getByRole('list', { name: 'Attached files' }).locator('img')).toBeVisible()

  // The stored picture is wider than a plain dialog: it opens as large as the window allows.
  await mainWindow.getByRole('button', { name: 'Preview photo.png' }).click()
  const dialog = mainWindow.getByRole('dialog', { name: 'photo.png' })
  const picture = dialog.getByRole('img', { name: 'photo.png' })
  await expect(picture).toBeVisible()
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
    .toEqual([1568, 784])
  const drawn = (await picture.boundingBox())!
  expect(drawn.width).toBeGreaterThan(640)
  expect(Math.abs(drawn.height - drawn.width / 2)).toBeLessThanOrEqual(1)
  const around = await dialog.evaluate((el) => {
    const { left, top, right, bottom } = el.getBoundingClientRect()
    return {
      inside: left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight,
      scrolls: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight
    }
  })
  expect(around).toEqual({ inside: true, scrolls: false })
  await mainWindow.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await box.fill('describe')
  await box.press('Enter')
  await expect(copies).toHaveCount(1, { timeout: 20_000 })

  const bodies = await sent()
  const content = bodies[bodies.length - 1].messages.at(-1)?.content
  expect(Array.isArray(content)).toBe(true)
  const parts = content as { type: string; text?: string; image_url?: { url: string } }[]
  expect(parts[0].type).toBe('image_url')
  expect(parts[0].image_url?.url.startsWith('data:image/jpeg;base64,')).toBe(true)
  expect(parts[parts.length - 1]).toEqual({ type: 'text', text: 'describe' })
})

test('Branch on the first answer opens a new chat with only the first turn, and Back returns', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const copies = conversation.getByRole('button', { name: 'Copy answer' })
  const heading = mainWindow.getByRole('heading', { level: 1 })

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await box.fill('first')
  await box.press('Enter')
  await expect(copies).toHaveCount(1, { timeout: 20_000 })
  // A message sent while the first run still finishes (its title step) queues into it: wait until it is over.
  await expect(conversation.getByRole('button', { name: 'Rewind message' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
    { timeout: 20_000 }
  )
  await box.fill('second')
  await box.press('Enter')
  await expect(copies).toHaveCount(2, { timeout: 20_000 })
  const title = (await heading.textContent()) ?? ''

  await conversation.getByRole('button', { name: 'Branch from here' }).first().click()

  await expect(heading).toHaveText(`${title} (branch)`)
  await expect(conversation.getByText('first', { exact: true })).toBeVisible()
  await expect(conversation.getByText('second', { exact: true })).toHaveCount(0)
  await expect(copies).toHaveCount(1)
  await expect(conversation.getByText('Branched from')).toBeVisible()
  await expect(conversation.getByRole('button', { name: title, exact: true })).toBeVisible()

  await mainWindow.getByRole('button', { name: 'Back' }).click()

  await expect(heading).toHaveText(title)
  await expect(copies).toHaveCount(2)
  await expect(
    mainWindow
      .getByRole('list', { name: 'Chats' })
      .getByRole('button', { name: `${title} (branch)`, exact: true })
  ).toBeVisible()
})

test('Branch from the sidebar opens a branch of the whole chat, nested under its source', async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })
  const copies = conversation.getByRole('button', { name: 'Copy answer' })
  const heading = mainWindow.getByRole('heading', { level: 1 })

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await box.fill('first')
  await box.press('Enter')
  await expect(copies).toHaveCount(1, { timeout: 20_000 })
  await expect(conversation.getByRole('button', { name: 'Rewind message' })).not.toHaveAttribute(
    'aria-disabled',
    'true',
    { timeout: 20_000 }
  )
  const title = (await heading.textContent()) ?? ''

  // Every fake chat shares one title, so the row is found by being the current one.
  await mainWindow
    .getByRole('list', { name: 'Chats' })
    .locator('[aria-current="page"]')
    .click({ button: 'right' })
  await mainWindow.getByRole('menuitem', { name: 'Branch' }).click()

  await expect(heading).toHaveText(`${title} (branch)`)
  await expect(conversation.getByText('first', { exact: true })).toBeVisible()
  await expect(copies).toHaveCount(1)
  await expect(
    mainWindow.getByRole('list', { name: `Branches of ${title}` }).locator('[aria-current="page"]')
  ).toHaveCount(1)
})

test('a pinned chat stays pinned after a restart, and leaves the archive from its header', async () => {
  // Every fake chat shares one title, so the row is found by being the current one.
  const current = (group: string): Locator =>
    mainWindow.getByRole('list', { name: group }).locator('[aria-current="page"]')
  const choose = async (group: string, item: string): Promise<void> => {
    await current(group).click({ button: 'right' })
    await mainWindow.getByRole('menuitem', { name: item, exact: true }).click()
  }

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  await box.fill('keep this')
  await box.press('Enter')
  await expect(
    mainWindow.getByRole('log', { name: 'Conversation' }).getByRole('button', { name: 'Rewind message' })
  ).not.toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 })

  await choose('Chats', 'Pin')
  await expect(current('Pinned')).toHaveCount(1)

  await expect.poll(savedRoute).toMatch(/^chat\//)
  await app.close()
  await launch()
  await expect(current('Pinned')).toHaveCount(1)

  await choose('Pinned', 'Archive')
  await expect(mainWindow.getByRole('list', { name: 'Pinned' })).toHaveCount(0)
  await expect(mainWindow.getByRole('button', { name: 'Archived', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false'
  )
  await expect(current('Archived')).toHaveCount(1)

  const unarchive = mainWindow.getByRole('button', { name: 'Unarchive', exact: true })
  // A title too long for the header must not push the button under the title bar's own.
  await current('Archived').click({ button: 'right' })
  await mainWindow.getByRole('menuitem', { name: 'Rename', exact: true }).click()
  await mainWindow.getByRole('textbox', { name: 'Chat title' }).fill('A very long title '.repeat(10))
  await mainWindow.keyboard.press('Enter')
  await expect(mainWindow.getByRole('heading', { name: /^A very long title/ })).toBeVisible()
  const edge = await unarchive.evaluate((button) => button.getBoundingClientRect().right)
  const next = await mainWindow
    .getByRole('button', { name: 'Side panel' })
    .evaluate((button) => button.getBoundingClientRect().left)
  expect(edge).toBeLessThanOrEqual(next)
  await unarchive.click()
  await expect(unarchive).toHaveCount(0)
  await expect(current('Chats')).toHaveCount(1)
})

// Last in the file: it leaves web search on in lastOptions, which would make later new chats search.
test("a search set up in Settings reaches the provider with its key, the page text reaches the model, and the answer's sentence opens the page in the side panel", async () => {
  const box = mainWindow.getByRole('textbox', { name: 'Message' })
  const conversation = mainWindow.getByRole('log', { name: 'Conversation' })

  await mainWindow.keyboard.press('Control+,')
  const settings = mainWindow.getByRole('dialog', { name: 'Settings' })
  await settings.getByRole('navigation', { name: 'Settings sections' }).getByText('Chat').click()
  await settings.getByRole('combobox', { name: 'Provider' }).click()
  // The list opens in a portal, outside the dialog.
  await mainWindow.getByRole('option', { name: 'Brave Search' }).click()
  await settings.getByLabel('Brave Search key').fill('test-key')
  await settings.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(settings.getByText('Key saved')).toBeVisible()
  await mainWindow.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)

  await mainWindow.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'New chat' }).click()
  await mainWindow.getByRole('button', { name: 'Add files and tools' }).click()
  // On for a first chat; check() only clicks when an earlier chat left it off.
  await mainWindow.getByRole('menuitemcheckbox', { name: 'Web search' }).check()
  await mainWindow.keyboard.press('Escape')
  await box.fill('llama news')
  await box.press('Enter')
  // The queries step and the answer each stream the fake reply.
  await expect(conversation.getByRole('button', { name: 'Copy answer' })).toHaveCount(1, { timeout: 60_000 })

  expect(searches.length).toBeGreaterThan(0)
  expect(searches[0].token).toBe('test-key')
  expect(searches[0].q).not.toBe('')
  // The queries request has max_tokens and is filtered out by sent().
  const request = JSON.stringify((await sent()).at(-1))
  expect(request).toContain("Web results for this message (don't cite them inline or list them):")
  expect(request).toContain(`[1] Alpha page — ${searchOrigin}/alpha`)
  expect(request).toContain('alpha page body')

  await expect(conversation.getByRole('list', { name: 'Sources' })).toHaveCount(0)
  // Test double: record what would open in the user's browser instead of really opening it.
  await app.evaluate(({ shell }) => {
    const recorder = globalThis as typeof globalThis & { openedExternally: string[] }
    recorder.openedExternally = []
    shell.openExternal = async (url: string): Promise<void> => {
      recorder.openedExternally.push(url)
    }
  })
  const openedExternally = (): Promise<string[]> =>
    app.evaluate(() => (globalThis as typeof globalThis & { openedExternally: string[] }).openedExternally)

  const pill = conversation.locator('[aria-description="Closest passage: Alpha page, 127.0.0.1"]')
  await expect(pill).toHaveAccessibleName('127.0.0.1')
  await pill.focus()
  await pill.press('Enter')

  const panel = mainWindow.getByRole('region', { name: 'Side panel' })
  await expect(panel.getByRole('tab', { name: 'Alpha page', exact: true })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  // Chromium takes the text fragment off the address it reports.
  await expect(panel.getByRole('textbox', { name: 'Address' })).toHaveValue(`${searchOrigin}/alpha`)
  const alpha = (): Page | undefined =>
    app.windows().find((window) => window.url().startsWith(`${searchOrigin}/alpha`))
  await expect.poll(() => alpha() !== undefined).toBe(true)
  await expect(alpha()!.getByText('alpha page body')).toBeVisible()
  expect(await openedExternally()).toEqual([])
})
