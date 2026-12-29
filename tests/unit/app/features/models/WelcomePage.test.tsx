import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { coreApi } from '@app/core/coreApi'
import { settingsOpened } from '@app/store/uiSlice'
import { WelcomePage } from '@app/features/models'
import { Shell } from '@app/shell/Shell'
import { coreWrites } from '../../../fakeCoreHttp'
import {
  exampleCatalogEntry,
  exampleConnection,
  exampleHardware,
  renderWithStore
} from '../../../renderWithStore'
import type { ModelInfo } from '@app/core/types'
import type { DownloadItem } from '@app/core/types'
import type { CatalogEntry, CatalogView } from '@app/features/models/catalogView'

const GB = 1024 ** 3
const ready = { status: 'ready', port: 1234, version: '1', connection: exampleConnection } as const
const title = "Let's get you a model"

const qwen: CatalogEntry = {
  id: 'qwen3-8b',
  name: 'Qwen3 8B',
  summary: 'Good all-round answers.',
  tags: ['chat'],
  licence: 'Apache-2.0',
  sizeBytes: 5 * GB,
  needsGB: 7,
  rank: 1,
  fit: 'fits',
  installed: false,
  diskShortBytes: 0
}
const catalog: CatalogView = { entries: [qwen], diskFreeBytes: 100 * GB, recommended: qwen.id }

const three = (patch: Partial<CatalogEntry> = {}): CatalogView => ({
  entries: [
    { ...qwen, id: 'smart-12b', name: 'Smart 12B', needsGB: 9, rank: 3, sizeBytes: 6.7 * GB, ...patch },
    { ...qwen, id: 'mid-9b', name: 'Mid 9B', needsGB: 8, rank: 2, sizeBytes: 6.1 * GB },
    { ...qwen, id: 'small-4b', name: 'Small 4B', needsGB: 5, rank: 1, sizeBytes: 3.2 * GB }
  ],
  diskFreeBytes: 100 * GB,
  recommended: 'smart-12b'
})

const item = (patch: Partial<DownloadItem> = {}): DownloadItem => ({
  id: qwen.id,
  name: `${qwen.id}.gguf`,
  state: 'downloading',
  bytes: 4.1 * GB,
  total: 5 * GB,
  speed: 0.5 * GB,
  ...patch
})

const engineItem = (patch: Partial<DownloadItem> = {}): DownloadItem => ({
  id: 'engine-cuda',
  name: 'cuda.zip',
  state: 'downloading',
  bytes: 0.3 * GB,
  total: 0.7 * GB,
  speed: 0.5 * GB,
  ...patch
})

const chatModel: ModelInfo = {
  id: 'Qwen3-8B',
  state: 'stopped',
  busy: false,
  sizeBytes: 5 * GB,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: 'Qwen3-8B',
  quant: null,
  tags: [],
  memory: null
}

const page = (): HTMLElement => screen.getByRole('region', { name: title })
const writes = (http: Parameters<typeof coreWrites>[0]): string[] =>
  coreWrites(http).map((write) => `${write.method} ${write.path}`)

describe('welcome page, the choice', () => {
  it('offers three models, Smartest chosen, and downloads it', async () => {
    const { coreHttp } = renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog: three() } })

    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
    const group = await screen.findByRole('radiogroup', { name: 'Model' })
    expect(
      within(group)
        .getAllByRole('radio')
        .map((radio) => radio.getAttribute('aria-label'))
    ).toEqual(['Smart 12B, Smartest, 6.7 GB', 'Mid 9B, Balanced, 6.1 GB', 'Small 4B, Fastest, 3.2 GB'])
    expect(within(group).getByRole('radio', { name: 'Smart 12B, Smartest, 6.7 GB' })).toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'Download Smart 12B' }))
    await waitFor(() =>
      expect(coreWrites(coreHttp)).toEqual([
        { method: 'POST', path: '/api/downloads', body: { catalogId: 'smart-12b' } }
      ])
    )
  })

  it('downloads the model that was clicked', async () => {
    const { coreHttp } = renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog: three() } })

    fireEvent.click(await screen.findByRole('radio', { name: 'Small 4B, Fastest, 3.2 GB' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Download Small 4B' }))

    await waitFor(() =>
      expect(coreWrites(coreHttp)).toEqual([
        { method: 'POST', path: '/api/downloads', body: { catalogId: 'small-4b' } }
      ])
    )
  })

  it('moves the choice with the arrow keys, wrapping from the first to the last', async () => {
    renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog: three() } })
    const first = await screen.findByRole('radio', { name: 'Smart 12B, Smartest, 6.7 GB' })
    act(() => first.focus())

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })

    const last = screen.getByRole('radio', { name: 'Small 4B, Fastest, 3.2 GB' })
    await waitFor(() => expect(last).toHaveFocus())
    await waitFor(() => expect(last).toBeChecked())
  })

  it('shows one model as plain text with no word', async () => {
    renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog } })

    expect(await screen.findByText('5.0 GB')).toBeInTheDocument()
    expect(screen.getByText('Qwen3 8B')).toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })
})

describe('welcome page, other states of the box', () => {
  it('is busy while it looks at the PC', () => {
    renderWithStore(<WelcomePage onSeeOtherModels={vi.fn()} />)

    expect(screen.getByRole('group', { name: 'Looking at your PC' })).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByRole('img', { name: 'Ember, loading' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'See other models' })).not.toBeInTheDocument()
  })

  it('says so when the suggestions fail, and shows the model after Try again', async () => {
    const { core, coreHttp } = renderWithStore(<Shell />, {}, { coreState: { status: 'starting' } })
    coreHttp.answer('/api/catalog', { error: 'internal', message: 'down' }, { status: 500 })
    core.emitState(ready)

    expect(await screen.findByText("Couldn't load the suggestions.")).toBeInTheDocument()

    coreHttp.answer('/api/catalog', {
      entries: [
        exampleCatalogEntry({
          id: qwen.id,
          name: qwen.name,
          files: [{ name: 'a.gguf', sha256: 'f'.repeat(64), sizeBytes: 5 * GB }]
        })
      ],
      diskFreeBytes: 100 * GB,
      recommended: qwen.id
    })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByRole('button', { name: 'Download Qwen3 8B' })).toBeInTheDocument()
  })

  it('says so when no model fits, and opens the model list', async () => {
    renderWithStore(
      <Shell />,
      {},
      {
        coreState: ready,
        setup: { catalog: { entries: [{ ...qwen, fit: 'tooBig' }], diskFreeBytes: null, recommended: null } }
      }
    )

    expect(await screen.findByText('None of our models will run well on this PC.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'See other models' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Download/ })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'See all models' }))

    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    expect(await within(dialog).findByRole('region', { name: 'Get more models' })).toBeInTheDocument()
  })

  it('says why answers will be slow, without an alert', async () => {
    const slower = { ...catalog, entries: [{ ...qwen, fit: 'slower' as const }] }
    const { unmount } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog: slower, hardware: { ...exampleHardware, gpu: null } } }
    )
    expect(await screen.findByText('No graphics card found, so answers will be slow.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    unmount()

    renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog: slower } })
    expect(
      await screen.findByText('These are big for your graphics card, so answers will be slow.')
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('welcome page, space and refusals', () => {
  it('disables Download for missing space, offers the folder, and enables it for a smaller model', async () => {
    const { pick } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog: three({ diskShortBytes: 2 * GB }) } }
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Needs about 2.0 GB more free space.')
    expect(screen.getByRole('button', { name: 'Download Smart 12B' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Change folder…' }))
    await waitFor(() => expect(pick).toHaveBeenCalledWith('modelsDir'))

    fireEvent.click(screen.getByRole('radio', { name: 'Small 4B, Fastest, 3.2 GB' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Download Small 4B' })).toBeEnabled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('counts the faster engine in the size and the space', async () => {
    renderWithStore(
      <Shell />,
      {},
      {
        coreState: ready,
        setup: { catalog: { ...catalog, diskFreeBytes: 7 * GB } },
        engines: { cudaBytes: 0.7 * GB }
      }
    )

    expect(await screen.findByText('5.7 GB')).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('Needs about 717 MB more free space.')
  })

  it("shows core's reason when the folder can not be written to, with Change folder…", async () => {
    const { coreHttp, pick } = renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog } })
    coreHttp.respond('POST', '/api/downloads', () => ({
      status: 409,
      body: { error: 'models_folder_unwritable', message: "The models folder can't be written to." }
    }))

    fireEvent.click(await screen.findByRole('button', { name: 'Download Qwen3 8B' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("The models folder can't be written to.")
    pick.mockResolvedValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'Change folder…' }))

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Change folder…' })).not.toBeInTheDocument()
  })

  it("shows core's reason for another refusal, without Change folder…", async () => {
    const { coreHttp } = renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog } })
    coreHttp.respond('POST', '/api/downloads', () => ({
      status: 409,
      body: { error: 'already_installed', message: 'that model is already installed' }
    }))

    fireEvent.click(await screen.findByRole('button', { name: 'Download Qwen3 8B' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('that model is already installed')
    expect(screen.queryByRole('button', { name: 'Change folder…' })).not.toBeInTheDocument()
  })

  it('shows the reason when choosing the folder fails', async () => {
    const { pick } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog: { ...catalog, entries: [{ ...qwen, diskShortBytes: 2 * GB }] } } }
    )
    pick.mockRejectedValueOnce(new Error("Error invoking remote method 'files:pick': Error: disk full"))

    fireEvent.click(await screen.findByRole('button', { name: 'Change folder…' }))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('disk full'))
  })

  it('has no Change folder… on a host without files', async () => {
    renderWithStore(
      <Shell />,
      {},
      {
        coreState: ready,
        omit: ['files'],
        setup: { catalog: { ...catalog, entries: [{ ...qwen, diskShortBytes: 2 * GB }] } }
      }
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Needs about 2.0 GB more free space.')
    expect(screen.queryByRole('button', { name: 'Change folder…' })).not.toBeInTheDocument()
  })
})

describe('welcome page, a download', () => {
  it('waits, downloads with time left, and checks', async () => {
    const { setup } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item({ state: 'queued', bytes: 0 })] } }
    )

    expect(await screen.findByText('Waiting…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pause Qwen3 8B' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel Qwen3 8B' })).toBeInTheDocument()

    setup.emitDownloads([item()])
    expect(await screen.findByText('4.1 of 5.0 GB · less than 1 min left')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Download progress' })).toHaveAttribute(
      'aria-valuenow',
      '82'
    )

    setup.emitDownloads([item({ state: 'verifying', bytes: 5 * GB })])
    expect(await screen.findByText('Checking…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Pause/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Cancel/ })).not.toBeInTheDocument()
  })

  it("shows the download in Ember's face", async () => {
    const { setup } = renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog } })
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, idle' })).toBeInTheDocument())

    setup.emitDownloads([item()])
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, loading 82%' })).toBeInTheDocument())

    setup.emitDownloads([item({ state: 'error', error: 'the connection dropped' })])
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, error' })).toBeInTheDocument())
  })

  it('pauses the model', async () => {
    const { coreHttp } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item()] } }
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Pause Qwen3 8B' }))

    await waitFor(() => expect(writes(coreHttp)).toEqual(['POST /api/downloads/qwen3-8b/pause']))
  })

  it('pauses the model, then the engine, when both are moving', async () => {
    const { coreHttp } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item({ state: 'queued', bytes: 0 }), engineItem()] } }
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Pause Qwen3 8B' }))

    await waitFor(() => expect(coreWrites(coreHttp)).toHaveLength(2))
    expect(writes(coreHttp)).toEqual([
      'POST /api/downloads/qwen3-8b/pause',
      'POST /api/downloads/engine-cuda/pause'
    ])
  })

  it('cancels the model', async () => {
    const { coreHttp } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item()] } }
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Qwen3 8B' }))

    await waitFor(() => expect(writes(coreHttp)).toEqual(['DELETE /api/downloads/qwen3-8b']))
  })

  it('shows a pause as Paused and resumes it', async () => {
    const { coreHttp, setup } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item()] } }
    )
    await screen.findByRole('button', { name: 'Pause Qwen3 8B' })

    setup.emitDownloads([item({ state: 'paused', speed: 0 })])

    expect(await screen.findByText('Paused · 4.1 of 5.0 GB')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, sleeping' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Resume Qwen3 8B', hidden: true }))
    await waitFor(() => expect(writes(coreHttp)).toEqual(['POST /api/downloads/qwen3-8b/resume']))
  })

  it.each([
    [
      'a lost connection',
      item({ state: 'paused', speed: 0, error: 'No connection' }),
      'Stopped: no connection'
    ],
    ['an error', item({ state: 'error', speed: 0, error: 'The disk is full' }), 'Stopped: the disk is full']
  ])('shows %s as Stopped, with Ember in error, and tries again', async (_case, stopped, text) => {
    const { coreHttp, setup } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item()] } }
    )
    await screen.findByRole('button', { name: 'Pause Qwen3 8B' })

    setup.emitDownloads([stopped])

    const status = await screen.findByText(text)
    expect(status).toHaveClass('text-destructive')
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, error' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Try again Qwen3 8B', hidden: true }))
    await waitFor(() => expect(writes(coreHttp)).toEqual(['POST /api/downloads/qwen3-8b/resume']))
  })

  it('names a Hugging Face download by its repository and quant', async () => {
    renderWithStore(
      <Shell />,
      {},
      {
        coreState: ready,
        setup: { catalog, downloads: [item({ id: 'hf:o/r:Q4_K_M', name: 'r-Q4_K_M.gguf' })] }
      }
    )

    expect(await screen.findByRole('button', { name: 'Pause o/r · Q4_K_M' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Download / })).not.toBeInTheDocument()
  })

  it('goes back to the choice with the cancelled model chosen', async () => {
    const { setup } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog: three(), downloads: [item({ id: 'small-4b' })] } }
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Small 4B' }))

    setup.emitDownloads([])

    expect(await screen.findByRole('radio', { name: 'Small 4B, Fastest, 3.2 GB' })).toBeChecked()
  })
})

describe('welcome page, a cancel before the catalog', () => {
  it('chooses the cancelled model even when the catalog answered after the queue', async () => {
    let release = (): void => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { coreHttp, setup, store } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog: three(), downloads: [item({ id: 'small-4b' })] } }
    )
    const original = coreHttp.fetch
    vi.stubGlobal('fetch', (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url).pathname === '/api/catalog') await held
      return original(input, init)
    }) as typeof fetch)
    await waitFor(() => expect(coreApi.endpoints.listDownloads.select()(store.getState()).data).toBeDefined())
    release()

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Small 4B' }))
    setup.emitDownloads([])

    expect(await screen.findByRole('radio', { name: 'Small 4B, Fastest, 3.2 GB' })).toBeChecked()
  })
})

describe('welcome page, focus', () => {
  it('keeps the focus on the button that replaces the one pressed', async () => {
    const { setup } = renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog } })
    const download = await screen.findByRole('button', { name: 'Download Qwen3 8B' })
    act(() => download.focus())
    fireEvent.click(download)

    setup.emitDownloads([item({ state: 'queued', bytes: 0 })])
    const pause = await screen.findByRole('button', { name: 'Pause Qwen3 8B' })
    await waitFor(() => expect(pause).toHaveFocus())

    setup.emitDownloads([item()])
    await screen.findByText('4.1 of 5.0 GB · less than 1 min left')
    expect(screen.getByRole('button', { name: 'Pause Qwen3 8B' })).toBe(pause)
    expect(pause).toHaveFocus()
  })

  it('moves the focus to the page when no button is left, and leaves it elsewhere', async () => {
    const { setup } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item()] } }
    )
    const cancel = await screen.findByRole('button', { name: 'Cancel Qwen3 8B' })
    act(() => cancel.focus())

    setup.emitDownloads([item({ state: 'verifying', bytes: 5 * GB })])

    await screen.findByText('Checking…')
    await waitFor(() => expect(page()).toHaveFocus())
  })

  it('never moves a focus that is on See other models', async () => {
    const { setup } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item()] } }
    )
    const other = await screen.findByRole('button', { name: 'See other models' })
    act(() => other.focus())

    setup.emitDownloads([item({ state: 'verifying', bytes: 5 * GB })])
    await screen.findByText('Checking…')
    setup.emitDownloads([item({ state: 'paused', speed: 0 })])
    await screen.findByText(/^Paused/)

    expect(other).toHaveFocus()
  })
})

describe('welcome page with the faster engine', () => {
  const cudaBytes = 767_031_811
  const posts = (http: Parameters<typeof coreWrites>[0]): unknown[] =>
    coreWrites(http)
      .filter((write) => write.method === 'POST' && write.path === '/api/downloads')
      .map((write) => write.body)
  const amd = {
    ...exampleHardware,
    gpu: { ...exampleHardware.gpu!, name: 'AMD Radeon RX 7800 XT', vendor: 'amd' }
  }

  it('offers the engine with the first model on an NVIDIA card, engine first', async () => {
    const { coreHttp } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog }, engines: { cudaBytes } }
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Download Qwen3 8B' }))

    await waitFor(() => expect(posts(coreHttp)).toHaveLength(2))
    expect(posts(coreHttp)).toEqual([{ engine: 'cuda' }, { catalogId: 'qwen3-8b' }])
  })

  it('does nothing for a second press while the first is under way', async () => {
    const { coreHttp } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog }, engines: { cudaBytes } }
    )
    const download = await screen.findByRole('button', { name: 'Download Qwen3 8B' })

    fireEvent.click(download)
    fireEvent.click(download)

    await waitFor(() => expect(posts(coreHttp)).toHaveLength(2))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(posts(coreHttp)).toEqual([{ engine: 'cuda' }, { catalogId: 'qwen3-8b' }])
  })

  it('leaves the engine out on an AMD card', async () => {
    const { coreHttp } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, hardware: amd }, engines: { cudaBytes } }
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Download Qwen3 8B' }))

    await waitFor(() => expect(posts(coreHttp)).toEqual([{ catalogId: 'qwen3-8b' }]))
  })

  it.each([
    ['CUDA is stale', { engines: { cudaBytes, cuda: 'stale' as const } }],
    ['the build is bundled', { engines: { cudaBytes }, engineSettings: { build: 'bundled' as const } }],
    ['there is no CUDA pin', { engines: { cudaBytes: 0 } }]
  ])('leaves the engine out when %s', async (_name, options) => {
    const { coreHttp } = renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog }, ...options })

    fireEvent.click(await screen.findByRole('button', { name: 'Download Qwen3 8B' }))

    await waitFor(() => expect(posts(coreHttp)).toEqual([{ catalogId: 'qwen3-8b' }]))
  })

  it('still downloads the model when the engine is refused, without an alert', async () => {
    const { coreHttp } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog }, engines: { cudaBytes } }
    )
    coreHttp.respond('POST', '/api/downloads', (request) =>
      (request.body as { engine?: string }).engine
        ? { status: 409, body: { error: 'busy', message: 'already downloading' } }
        : { status: 202, body: {} }
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Download Qwen3 8B' }))

    await waitFor(() => expect(posts(coreHttp)).toEqual([{ engine: 'cuda' }, { catalogId: 'qwen3-8b' }]))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('counts the engine in Ember while the model waits behind it', async () => {
    renderWithStore(
      <Shell />,
      {},
      {
        coreState: ready,
        setup: { catalog, downloads: [item({ state: 'queued', bytes: 0 }), engineItem()] },
        engines: { cudaBytes }
      }
    )

    expect(await screen.findByRole('img', { name: /^Ember, loading \d+%$/ })).toBeInTheDocument()
  })

  it('adds the downloading engine to the one progress', async () => {
    renderWithStore(
      <Shell />,
      {},
      {
        coreState: ready,
        setup: { catalog, downloads: [item({ state: 'queued', bytes: 0 }), engineItem()] },
        engines: { cudaBytes }
      }
    )

    expect(await screen.findByText(/^0\.3 of 5\.7 GB · /)).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Download progress' })).toHaveAttribute(
      'aria-valuenow',
      '5'
    )
  })

  it('counts a finished engine in full', async () => {
    renderWithStore(
      <Shell />,
      {},
      {
        coreState: ready,
        setup: {
          catalog,
          downloads: [item({ bytes: 2 * GB }), engineItem({ state: 'done', bytes: 0.7 * GB })]
        }
      }
    )

    expect(await screen.findByText(/^2\.7 of 5\.7 GB/)).toBeInTheDocument()
  })

  it('leaves a failed engine out', async () => {
    renderWithStore(
      <Shell />,
      {},
      {
        coreState: ready,
        setup: {
          catalog,
          downloads: [item({ bytes: 1 * GB }), engineItem({ state: 'error', error: 'dropped' })]
        }
      }
    )

    expect(await screen.findByText(/^1\.0 of 5\.0 GB/)).toBeInTheDocument()
  })

  it('cancels both downloads', async () => {
    const { coreHttp } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item(), engineItem()] } }
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel Qwen3 8B' }))

    await waitFor(() => expect(coreWrites(coreHttp)).toHaveLength(2))
    expect(writes(coreHttp).sort()).toEqual([
      'DELETE /api/downloads/engine-cuda',
      'DELETE /api/downloads/qwen3-8b'
    ])
  })

  it('resumes both downloads', async () => {
    const { coreHttp, setup } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item(), engineItem()] } }
    )
    await screen.findByRole('button', { name: 'Cancel Qwen3 8B' })
    setup.emitDownloads([item({ state: 'paused' }), engineItem({ state: 'paused' })])

    fireEvent.click(await screen.findByRole('button', { name: 'Resume Qwen3 8B', hidden: true }))

    await waitFor(() => expect(coreWrites(coreHttp)).toHaveLength(2))
    expect(writes(coreHttp).sort()).toEqual([
      'POST /api/downloads/engine-cuda/resume',
      'POST /api/downloads/qwen3-8b/resume'
    ])
  })
})

describe('welcome page held for the burst', () => {
  const heading = (): HTMLElement | null => screen.queryByRole('heading', { name: title })
  const modelListed = async (store: ReturnType<typeof renderWithStore>['store']): Promise<void> => {
    await waitFor(() =>
      expect(coreApi.endpoints.listModels.select()(store.getState()).data?.models).toHaveLength(1)
    )
  }

  it('is not shown once there is a chat model', async () => {
    const { store } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, models: [chatModel], setup: { catalog } }
    )
    await modelListed(store)

    await waitFor(() => expect(screen.getByPlaceholderText('Ask anything…')).toBeInTheDocument())
    expect(heading()).not.toBeInTheDocument()
  })

  it('keeps the page until Ember has burst, then shows the chat page', async () => {
    const { core, setup, store } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item()] } }
    )
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, loading 82%' })).toBeInTheDocument())
    setup.emitDownloads([item({ state: 'verifying', bytes: 5 * GB })])
    core.emitModels([chatModel])
    await modelListed(store)
    expect(heading()).toBeInTheDocument()

    setup.emitDownloads([item({ state: 'done', bytes: 5 * GB })])
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, ready' })).toBeInTheDocument())
    await waitFor(() => expect(screen.getByPlaceholderText('Ask anything…')).toBeInTheDocument(), {
      timeout: 2000
    })
    expect(heading()).not.toBeInTheDocument()
  })

  it('keeps the page when the model arrives while still downloading', async () => {
    const { core, store } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item()] } }
    )
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, loading 82%' })).toBeInTheDocument())
    core.emitModels([chatModel])
    await modelListed(store)

    expect(heading()).toBeInTheDocument()
  })

  it('drops the page at once with animations off', async () => {
    const { core, store } = renderWithStore(
      <Shell />,
      { motion: 'off' },
      { coreState: ready, setup: { catalog, downloads: [item()] } }
    )
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, loading 82%' })).toBeInTheDocument())
    core.emitModels([chatModel])
    await modelListed(store)

    await waitFor(() => expect(heading()).not.toBeInTheDocument(), { timeout: 300 })
  })

  it('drops the page at once when no download brought the model', async () => {
    const { core, store } = renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog } })
    await screen.findByRole('heading', { name: title })
    core.emitModels([chatModel])
    await modelListed(store)

    await waitFor(() => expect(heading()).not.toBeInTheDocument(), { timeout: 300 })
  })

  it('drops the page at once when core stops being ready', async () => {
    const { core } = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, setup: { catalog, downloads: [item({ state: 'verifying', bytes: 5 * GB })] } }
    )
    await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, loading' })).toBeInTheDocument())
    core.emitState({ status: 'starting' })

    await waitFor(() => expect(heading()).not.toBeInTheDocument(), { timeout: 300 })
  })

  describe('for a model that is not the recommended one', () => {
    const small = (patch: Partial<DownloadItem> = {}): DownloadItem =>
      item({ id: 'small-4b', state: 'verifying', bytes: 3.2 * GB, total: 3.2 * GB, ...patch })

    it('holds the page through the burst, then gives the message field the focus', async () => {
      const { core, setup, store } = renderWithStore(
        <Shell />,
        {},
        { coreState: ready, setup: { catalog: three(), downloads: [small()] } }
      )
      expect(await screen.findByText('Checking…')).toBeInTheDocument()
      core.emitModels([chatModel])
      await modelListed(store)
      expect(heading()).toBeInTheDocument()

      setup.emitDownloads([small({ state: 'done' })])

      await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, ready' })).toBeInTheDocument())
      expect(screen.getByText('Checking…')).toBeInTheDocument()
      await waitFor(() => expect(screen.getByPlaceholderText('Ask anything…')).toHaveFocus(), {
        timeout: 2000
      })
    })

    it('keeps showing it when the next download has started', async () => {
      const { core, setup, store } = renderWithStore(
        <Shell />,
        {},
        { coreState: ready, setup: { catalog: three(), downloads: [small()] } }
      )
      await screen.findByText('Checking…')
      core.emitModels([chatModel])
      await modelListed(store)

      setup.emitDownloads([small({ state: 'done' }), item({ id: 'mid-9b', state: 'downloading' })])

      await waitFor(() => expect(screen.getByRole('img', { name: 'Ember, ready' })).toBeInTheDocument())
    })

    it('does not hold the page for a download that finished while it stayed', async () => {
      const { core, setup, store } = renderWithStore(
        <Shell />,
        {},
        { coreState: ready, setup: { catalog: three(), downloads: [small()] } }
      )
      await screen.findByText('Checking…')
      setup.emitDownloads([small({ state: 'done' })])
      await screen.findByRole('radiogroup', { name: 'Model' })
      core.emitModels([chatModel])
      await modelListed(store)

      await waitFor(() => expect(heading()).not.toBeInTheDocument(), { timeout: 300 })
    })

    it('leaves the focus in Settings when the model arrives behind it', async () => {
      const { core, setup, store } = renderWithStore(
        <Shell />,
        {},
        { coreState: ready, setup: { catalog: three(), downloads: [small({ state: 'downloading' })] } }
      )
      await screen.findByRole('button', { name: 'Pause Small 4B' })
      act(() => {
        store.dispatch(settingsOpened({ section: 'general' }))
      })
      const dialog = await screen.findByRole('dialog', { name: 'Settings' })
      await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement))

      setup.emitDownloads([small()])
      core.emitModels([chatModel])
      await modelListed(store)
      setup.emitDownloads([small({ state: 'done' })])
      await waitFor(() => expect(screen.getByPlaceholderText('Ask anything…')).toBeInTheDocument(), {
        timeout: 2000
      })

      expect(dialog).toContainElement(document.activeElement as HTMLElement)
    })
  })
})
