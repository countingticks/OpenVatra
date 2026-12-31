import { readFile } from 'fs/promises'
import { join } from 'path'
import { expect, test, type ConsoleMessage, type Page } from '@playwright/test'
import { app, lastText, mainWindow, searches, searchOrigin, sent, setUpChatApp } from './chatApp'
import { minimalPdf, scannedPdf } from './pdfFixture'
import { solidPng } from './pngFixture'

setUpChatApp()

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
