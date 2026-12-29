import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Shell } from '@app/shell/Shell'
import type { DownloadItem, ModelInfo } from '@app/core/types'
import type { CatalogView } from '@app/features/models/catalogView'
import type { CoreState } from '@shared/core'
import { exampleConnection, renderWithStore } from '../../../renderWithStore'

const ready: CoreState = { status: 'ready', port: 53121, version: '0.4.0', connection: exampleConnection }

const tiny: ModelInfo = {
  id: 'tiny',
  state: 'stopped',
  busy: false,
  sizeBytes: 1024 ** 3,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: 'tiny',
  quant: null,
  tags: [],
  memory: null
}

const item = (id: string, patch: Partial<DownloadItem> = {}): DownloadItem => ({
  id,
  name: id,
  state: 'downloading',
  bytes: 0,
  total: 1000,
  speed: 10,
  ...patch
})

const catalog: CatalogView = {
  entries: [
    {
      id: 'qwen',
      name: 'Qwen3 8B',
      summary: 'A chat model.',
      tags: ['chat'],
      licence: 'Apache-2.0',
      sizeBytes: 1000,
      needsGB: 8,
      rank: 1,
      fit: 'fits',
      installed: false,
      diskShortBytes: 0
    }
  ],
  diskFreeBytes: null,
  recommended: 'qwen'
}

const messages = (): HTMLElement => screen.getByRole('status', { name: 'Messages' })
const texts = (): string[] =>
  within(messages())
    .queryAllByRole('button', { name: 'Close message' })
    .map((close) => close.parentElement!.querySelector('p')!.textContent!)

/** The window with core connected and the queue listed. */
async function show(
  models: ModelInfo[] = [tiny],
  downloads: DownloadItem[] = []
): Promise<ReturnType<typeof renderWithStore>> {
  const shown = renderWithStore(<Shell />, {}, { models, setup: { catalog, downloads } })
  await screen.findByText(/^(No chats yet|Chats couldn.t be loaded)$/)
  await act(async () => {})
  return shown
}

/** Lets these run in the window, with the ring to show that it has them. */
async function run(
  setup: ReturnType<typeof renderWithStore>['setup'],
  ...items: DownloadItem[]
): Promise<void> {
  setup.emitDownloads(items)
  await screen.findByRole('button', { name: `Downloads, ${items.length} running` })
  await act(async () => {})
}

async function end(
  setup: ReturnType<typeof renderWithStore>['setup'],
  ...items: DownloadItem[]
): Promise<void> {
  setup.emitDownloads(items)
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Downloads,/ })).toBeNull())
}

const lost = "m didn't download: No connection"

describe('how a download ended', () => {
  it.each<[string, DownloadItem[], string[]]>([
    ['done', [item('m', { state: 'done' })], ['m is ready']],
    ['failed', [item('m', { state: 'error', error: 'No connection' })], [lost]],
    ['paused by a lost connection', [item('m', { state: 'paused', error: 'No connection' })], [lost]],
    ['paused without a reason', [item('m', { state: 'paused' })], []],
    ['cancelled', [], []]
  ])('%s', async (_case, after, said) => {
    const { setup } = await show()
    await run(setup, item('m'))

    await end(setup, ...after)

    expect(texts()).toEqual(said)
    const alerts = within(messages()).queryAllByRole('alert')
    expect(alerts).toHaveLength(said.length && said[0] === lost ? 1 : 0)
  })

  it('is said again for one that was started again', async () => {
    const { setup } = await show()
    await run(setup, item('m'))
    await end(setup, item('m', { state: 'error', error: 'No connection' }))
    await run(setup, item('m'))

    await end(setup, item('m', { state: 'done' }))

    expect(texts()).toEqual([lost, 'm is ready'])
  })

  it('Show opens Settings on Models', async () => {
    const { setup } = await show()
    await run(setup, item('m'))
    await end(setup, item('m', { state: 'error', error: 'No connection' }))

    fireEvent.click(within(messages()).getByRole('button', { name: 'Show' }))

    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    expect(within(dialog).getByRole('heading', { name: 'Models' })).toBeInTheDocument()
  })

  it('is not said for what was done when the window opened, and only once', async () => {
    const old = item('old', { state: 'done' })
    const { setup } = await show([tiny], [old])
    expect(texts()).toEqual([])

    await run(setup, item('m'))
    await end(setup, old, item('m', { state: 'done' }))
    expect(texts()).toEqual(['m is ready'])
    fireEvent.click(within(messages()).getByRole('button', { name: 'Close message' }))
    await waitFor(() => expect(texts()).toEqual([]))

    setup.emitDownloads([old, item('m', { state: 'done' })])
    await act(async () => {})

    expect(texts()).toEqual([])
  })

  it('is said once core is back, for one that ended while it was away', async () => {
    const { setup, core, store } = await show()
    await run(setup, item('m'))

    core.emitState({ status: 'starting' })
    expect(store.getState().coreConnection).toBeNull()
    setup.emitDownloads([item('m', { state: 'done' })])
    await act(async () => {})
    expect(texts()).toEqual([])

    core.emitState(ready)

    await waitFor(() => expect(texts()).toEqual(['m is ready']))
    await act(async () => {})
    expect(texts()).toEqual(['m is ready'])
  })

  it('is not said for what the welcome page shows, but for a model that ran on beside it', async () => {
    const shown = renderWithStore(<Shell />, {}, { setup: { catalog } })
    await screen.findByRole('button', { name: 'Download Qwen3 8B' })
    await run(shown.setup, item('engine-cuda'), item('qwen'), item('second', { state: 'queued' }))

    // Core lists the new model before it marks the download done.
    shown.core.emitModels([tiny])
    await screen.findByText(/^(No chats yet|Chats couldn.t be loaded)$/)
    await act(async () => {})
    await end(
      shown.setup,
      item('engine-cuda', { state: 'done' }),
      item('qwen', { state: 'done' }),
      item('second', { state: 'done' })
    )

    expect(texts()).toEqual(['second is ready'])
  })

  it.each([
    ['qwen', 'Qwen3 8B is ready'],
    ['hf:o/r:Q4_K_M', 'o/r · Q4_K_M is ready'],
    ['engine-cuda', 'Faster engine is ready']
  ])('names %s as Settings does', async (id, said) => {
    const { setup } = await show()
    await run(setup, item(id, { name: 'file.gguf' }))

    await end(setup, item(id, { name: 'file.gguf', state: 'done' }))

    expect(texts()).toEqual([said])
  })
})
