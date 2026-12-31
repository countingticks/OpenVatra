// What the chat specs share: the app with its real core, a fake model server and a fake web search. Playwright runs
// files side by side but the tests of one file in order, so the chat tests are split over several files.
import { execFile } from 'child_process'
import { createServer, type Server } from 'http'
import type { AddressInfo } from 'net'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { promisify } from 'util'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ggufHeader } from './ggufHeader'
import { appArgs, createUserDataDir, removeUserDataDir, seedCoreModels } from './testProfile'

const run = promisify(execFile)

/** The fake model's answer: sixty words, one chunk each. */
export const words = Array.from({ length: 60 }, (_, i) => `w${i + 1}`)
export const answer = words.join(' ')

export let app: ElectronApplication
export let mainWindow: Page
export let userDataDir: string
export let workDir: string
let searchServer: Server
export let searchOrigin: string
let tokenDelay: string
/** What the fake Brave saw: each search's key header and query. */
export const searches: { token: string; q: string }[] = []

type PageWithApi = { api: { core: { getState(): Promise<{ status: string }> } } }

/** Starts the app on this test's profile and waits for core; `beforeReady` runs once the window is up. */
export async function launch(beforeReady: () => Promise<void> = async () => {}): Promise<void> {
  app = await electron.launch({
    args: appArgs(userDataDir),
    env: {
      ...process.env,
      OPENVATRA_E2E: '1',
      OPENVATRA_TEST_SEARCH: searchOrigin,
      // The side panel refuses this PC's addresses; here the search server stands for a public site.
      OPENVATRA_TEST_SITES: `127.0.0.1=${new URL(searchOrigin).host}`,
      FAKE_SERVER_REPLY: answer,
      FAKE_SERVER_TOKEN_DELAY: tokenDelay,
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

interface Body {
  max_tokens?: number
  messages: { role: string; content: unknown }[]
  chat_template_kwargs?: { enable_thinking?: boolean }
}
export const lastText = (body: Body): string => {
  const content = body.messages[body.messages.length - 1]?.content
  return typeof content === 'string' ? content : JSON.stringify(content)
}
/** The answer requests the fake model server saw, in order. */
export const sent = async (): Promise<Body[]> => {
  const log = await readFile(join(workDir, 'requests.jsonl'), 'utf8').catch(() => '')
  // Title requests set max_tokens; the answers do not.
  return log
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Body)
    .filter((body) => body.max_tokens === undefined)
}

export async function savedRoute(): Promise<string> {
  const text = await readFile(join(userDataDir, 'settings.json'), 'utf8').catch(() => '{}')
  return (JSON.parse(text) as { lastRoute?: string }).lastRoute ?? ''
}

/**
 * Starts the app before the file's tests and closes it after them. The real core.exe is started by the app; only
 * llama-server is replaced, by the fake server from core/testdata, which waits `delay` before each word.
 */
export function setUpChatApp(delay = '10ms'): void {
  test.beforeAll(async () => {
    tokenDelay = delay
    // One worker runs several files, and they share this module.
    searches.length = 0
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

  test.afterAll(async () => {
    await app.close().catch(() => undefined)
    await new Promise((resolve) => searchServer.close(resolve))
    await removeUserDataDir(userDataDir)
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })
}
