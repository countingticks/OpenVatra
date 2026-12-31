import { readFile } from 'fs/promises'
import { join } from 'path'
import { expect, test, type Locator } from '@playwright/test'
import {
  answer,
  app,
  lastText,
  launch,
  mainWindow,
  savedRoute,
  sent,
  setUpChatApp,
  words,
  workDir,
  userDataDir
} from './chatApp'

setUpChatApp()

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
