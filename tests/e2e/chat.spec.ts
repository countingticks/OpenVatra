import { expect, test, type Locator, type Page } from '@playwright/test'
import { answer, app, launch, mainWindow, savedRoute, setUpChatApp } from './chatApp'

// Slow on purpose: about six seconds of answer to hide the window and reload the page in.
setUpChatApp('100ms')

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
