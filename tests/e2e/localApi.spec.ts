import { createServer } from 'net'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { appArgs, createUserDataDir, removeUserDataDir } from './testProfile'

let app: ElectronApplication
let mainWindow: Page
let userDataDir: string

test.beforeAll(async () => {
  userDataDir = await createUserDataDir()
  app = await electron.launch({ args: appArgs(userDataDir) })
  mainWindow = await app.firstWindow()
  await mainWindow.getByRole('button', { name: 'Settings' }).click()
})

test.afterAll(async () => {
  await app.close()
  await removeUserDataDir(userDataDir)
})

/** A port nothing listens on right now: the OS picks one, and it is given back before the app uses it. */
async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  if (typeof address !== 'object' || address === null) throw new Error('no port')
  return address.port
}

test('the local API answers on its port with its key, and refuses without it', async () => {
  const dialog = mainWindow.getByRole('dialog', { name: 'Settings' })
  const port = await freePort()

  const portBox = dialog.getByRole('textbox', { name: 'Port' })
  await portBox.fill(String(port))
  await portBox.press('Enter')
  await dialog.getByRole('switch', { name: 'Local API' }).click()
  await expect(dialog.getByText('Listening')).toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Address' })).toHaveValue(`http://127.0.0.1:${port}/v1`)

  await dialog.getByRole('button', { name: 'Show key' }).click()
  const key = await dialog.getByRole('textbox', { name: 'API key' }).inputValue()
  expect(key).not.toBe('')

  const url = `http://127.0.0.1:${port}/v1/models`
  const allowed = await fetch(url, { headers: { Authorization: `Bearer ${key}` } })
  expect(allowed.status).toBe(200)
  expect(((await allowed.json()) as { object: string }).object).toBe('list')
  expect((await fetch(url)).status).toBe(401)
})
