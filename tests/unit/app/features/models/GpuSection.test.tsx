import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Shell } from '@app/shell/Shell'
import { coreApi } from '@app/core/coreApi'
import type { LlamaServerSettings } from '@app/core/generated'
import { settingsClosed, settingsOpened } from '@app/store/uiSlice'
import type { DownloadItem, HardwareReport, ModelInfo } from '@app/core/types'
import { coreWrites, type FakeCoreHttp } from '../../../fakeCoreHttp'
import { exampleConnection, exampleHardware, renderWithStore } from '../../../renderWithStore'

const gib = 1024 ** 3
const ready = { status: 'ready', port: 1234, version: '1', connection: exampleConnection } as const

const model = (state: ModelInfo['state'], id = 'Qwen3-8B', vramGib: number | null = null): ModelInfo => ({
  id,
  state,
  busy: false,
  sizeBytes: 1,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: id,
  quant: null,
  tags: [],
  memory: vramGib === null ? null : { vramBytes: vramGib * gib, ramBytes: 0 }
})

const download = (state: DownloadItem['state'], extra: Partial<DownloadItem> = {}): DownloadItem => ({
  id: 'engine-cuda',
  name: 'engine.zip',
  state,
  bytes: 0,
  total: 100,
  speed: 0,
  ...extra
})

interface Setup {
  cuda?: 'none' | 'ready' | 'stale' | 'updating'
  fallback?: string | null
  cudaBytes?: number
  inUse?: 'bundled' | 'cuda' | 'custom'
  engineSettings?: Partial<LlamaServerSettings>
  hardware?: HardwareReport
  downloads?: DownloadItem[]
  models?: ModelInfo[]
}

/** Renders the app with Settings open on Models; every POST of the hardware refresh is answered. */
function show({
  cuda,
  fallback,
  cudaBytes,
  inUse,
  engineSettings,
  hardware,
  downloads,
  models
}: Setup = {}): ReturnType<typeof renderWithStore> {
  const rendered = renderWithStore(
    <Shell />,
    {},
    {
      coreState: ready,
      engines: { cuda: cuda ?? 'none', fallback, cudaBytes, inUse },
      engineSettings,
      models: models ?? [],
      setup: { hardware, downloads }
    }
  )
  rendered.coreHttp.answer('/api/hardware/refresh', hardware ?? exampleHardware, { method: 'POST' })
  act(() => {
    rendered.store.dispatch(settingsOpened({ section: 'models' }))
  })
  return rendered
}

const card = (): Promise<HTMLElement> => screen.findByRole('group', { name: 'Graphics card' })
const engine = (): HTMLElement => screen.getByRole('combobox', { name: 'Engine' })

/** Picks an option of the Engine dropdown; Base UI selects on the pointer's release, not on a bare click. */
async function pick(name: string): Promise<void> {
  fireEvent.click(engine())
  const option = await screen.findByRole('option', { name: new RegExp(`^${name}`) })
  fireEvent.pointerDown(option)
  fireEvent.mouseDown(option)
  fireEvent.pointerUp(option)
  fireEvent.mouseUp(option)
  fireEvent.click(option)
}

const builds = (http: FakeCoreHttp): LlamaServerSettings['build'][] =>
  coreWrites(http)
    .filter((write) => write.method === 'PUT' && write.path === '/api/config/engine.llamaserver')
    .map((write) => (write.body as { value: LlamaServerSettings }).value.build)
const writes = (http: FakeCoreHttp, method: string, path: string): number =>
  coreWrites(http).filter((write) => write.method === method && write.path === path).length

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('GpuSection', () => {
  it('names the card and its memory, with the full sentence as its title', async () => {
    show()
    const group = await card()

    expect(within(group).getByText('NVIDIA GeForce RTX 4070')).toBeInTheDocument()
    expect(within(group).getByText('11.0 GB free of 12 GB')).toBeInTheDocument()
    expect(within(group).getByTitle('NVIDIA GeForce RTX 4070, 12.0 GB of video memory')).toBeInTheDocument()
  })

  it('says so without a graphics card, and shows the RAM', async () => {
    show({ hardware: { gpu: null, ramBytes: 32 * gib } })
    const group = await card()

    expect(within(group).getByText('No graphics card')).toBeInTheDocument()
    expect(within(group).getByText('32 GB RAM')).toBeInTheDocument()
    expect(within(group).getByText('Models run on the CPU')).toBeInTheDocument()
    expect(within(group).queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Engine' })).not.toBeInTheDocument()
  })

  it('has no dropdown on an AMD card, and says Vulkan', async () => {
    const gpu = { ...exampleHardware.gpu!, name: 'AMD Radeon RX 7800 XT', vendor: 'amd' }
    show({ hardware: { ...exampleHardware, gpu } })
    await card()

    expect(screen.queryByRole('combobox', { name: 'Engine' })).not.toBeInTheDocument()
    expect(screen.getByText('Vulkan')).toBeInTheDocument()
  })

  it('has no dropdown with an engine of the user’s own', async () => {
    show({ engineSettings: { path: 'C:\\llama\\llama-server.exe' } })
    await card()

    expect(screen.queryByRole('combobox', { name: 'Engine' })).not.toBeInTheDocument()
    expect(screen.getByText('Your own llama-server.exe')).toBeInTheDocument()
  })

  it('shows Faster when CUDA is ready and the build is auto', async () => {
    show({ cuda: 'ready', engineSettings: { build: 'auto' } })
    await card()

    await waitFor(() => expect(engine()).toHaveTextContent('Faster'))
  })

  it('shows Compatible by default, while CUDA is not installed', async () => {
    show()
    await card()

    await waitFor(() => expect(engine()).toHaveTextContent('Compatible'))
  })

  it('shows Faster for a stored build cuda with CUDA ready', async () => {
    show({ cuda: 'ready', engineSettings: { build: 'cuda' } })
    await card()

    await waitFor(() => expect(engine()).toHaveTextContent('Faster'))
  })

  it('picking Faster with CUDA missing starts the download and writes build auto', async () => {
    const { coreHttp } = show()
    await card()

    await pick('Faster')

    await waitFor(() => expect(builds(coreHttp)).toEqual(['auto']))
    expect(coreWrites(coreHttp).find((write) => write.path === '/api/downloads')).toEqual({
      method: 'POST',
      path: '/api/downloads',
      body: { engine: 'cuda' }
    })
  })

  it('shows the download’s progress and cancels it', async () => {
    const { coreHttp } = show({
      engineSettings: { build: 'auto' },
      downloads: [download('downloading', { bytes: 5 })]
    })
    await card()

    expect(await screen.findByText('Downloading the faster engine · 5%')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the faster engine' }))

    await waitFor(() => expect(writes(coreHttp, 'DELETE', '/api/downloads/engine-cuda')).toBe(1))
    expect(builds(coreHttp)).toEqual([])
  })

  it('shows the automatic update’s progress, with Faster chosen and no Cancel', async () => {
    show({
      cuda: 'updating',
      engineSettings: { build: 'auto' },
      downloads: [download('downloading', { bytes: 40 })]
    })
    await card()

    expect(await screen.findByText('Updating the faster engine · 40%')).toBeInTheDocument()
    expect(engine()).toHaveTextContent('Faster')
    expect(screen.queryByRole('button', { name: 'Cancel the faster engine' })).not.toBeInTheDocument()
  })

  it('shows a paused download, resumes it without writing a build, or cancels it', async () => {
    const { coreHttp } = show({
      engineSettings: { build: 'auto' },
      downloads: [download('paused', { bytes: 42 })]
    })
    // A paused download opens the "Finish downloading?" prompt, which hides Settings from the role queries.
    expect(
      await screen.findByText('The faster engine is paused · 42%', {}, { timeout: 3000 })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel the faster engine', hidden: true })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Resume the faster engine', hidden: true }))
    await waitFor(() => expect(writes(coreHttp, 'POST', '/api/downloads/engine-cuda/resume')).toBe(1))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel the faster engine', hidden: true }))

    await waitFor(() => expect(writes(coreHttp, 'DELETE', '/api/downloads/engine-cuda')).toBe(1))
    expect(builds(coreHttp)).toEqual([])
  })

  it('keeps Faster and only Resume while a paused update waits', async () => {
    show({
      cuda: 'updating',
      engineSettings: { build: 'auto' },
      downloads: [download('paused', { bytes: 40 })]
    })

    const combobox = await screen.findByRole('combobox', { name: 'Engine', hidden: true })

    expect(combobox).toHaveTextContent('Faster')
    expect(screen.getByRole('button', { name: 'Resume the faster engine', hidden: true })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Cancel the faster engine', hidden: true })
    ).not.toBeInTheDocument()
  })

  it('shows a failed update’s error instead of the updating text', async () => {
    show({
      cuda: 'updating',
      engineSettings: { build: 'auto' },
      downloads: [download('error', { bytes: 10, error: 'The connection dropped.' })]
    })
    await card()

    expect(await screen.findByRole('alert')).toHaveTextContent('The connection dropped.')
    expect(screen.queryByText(/Updating the faster engine/)).not.toBeInTheDocument()
  })

  it('picking Compatible while updating writes build bundled and cancels the download', async () => {
    const { coreHttp } = show({
      cuda: 'updating',
      engineSettings: { build: 'auto' },
      downloads: [download('downloading', { bytes: 5 })]
    })
    await card()
    await waitFor(() => expect(engine()).toHaveTextContent('Faster'))

    await pick('Compatible')

    await waitFor(() => expect(builds(coreHttp)).toEqual(['bundled']))
    await waitFor(() => expect(writes(coreHttp, 'DELETE', '/api/downloads/engine-cuda')).toBe(1))
  })

  describe('the fallback sentence', () => {
    const sentence =
      'The previous fast engine didn’t start, so the compatible one is used until the update finishes.'

    it('is shown in warning colour, also while the update runs', async () => {
      show({
        cuda: 'updating',
        fallback: sentence,
        engineSettings: { build: 'auto' },
        downloads: [download('downloading', { bytes: 40 })]
      })
      await card()

      expect(await screen.findByText(sentence)).toHaveClass('text-warning')
      expect(screen.queryByText(/Updating the faster engine/)).not.toBeInTheDocument()
    })

    it('is left out on an AMD card', async () => {
      const gpu = { ...exampleHardware.gpu!, name: 'AMD Radeon RX 7800 XT', vendor: 'amd' }
      show({ cuda: 'updating', fallback: sentence, hardware: { ...exampleHardware, gpu } })
      await card()

      expect(screen.getByText('Vulkan')).toBeInTheDocument()
      expect(screen.queryByText(sentence)).not.toBeInTheDocument()
    })
  })

  describe('the engine note', () => {
    const bytes = 661101768
    const described = async (name: string): Promise<string> => {
      fireEvent.click(engine())
      const option = await screen.findByRole('option', { name: new RegExp(`^${name}`) })
      const description = option.getAttribute('aria-describedby')
      const text = description ? (document.getElementById(description)?.textContent ?? '') : ''
      fireEvent.keyDown(option, { key: 'Escape' })
      return text
    }

    it('gives the download’s size while CUDA is not installed', async () => {
      show({ cudaBytes: bytes })
      await card()

      expect(await described('Faster')).toBe('CUDA, 630 MB')
    })

    it('gives the size for a stale build not in use, and only CUDA once it is in use', async () => {
      const first = show({ cuda: 'stale', cudaBytes: bytes, engineSettings: { build: 'bundled' } })
      await card()
      expect(await described('Faster')).toBe('CUDA, 630 MB')
      first.unmount()

      show({ cuda: 'stale', cudaBytes: bytes, inUse: 'cuda', engineSettings: { build: 'auto' } })
      await card()

      expect(await described('Faster')).toBe('CUDA')
    })

    it('says only CUDA when it is ready or updating, and Vulkan for Compatible', async () => {
      show({ cuda: 'ready', cudaBytes: bytes, engineSettings: { build: 'bundled' } })
      await card()

      expect(await described('Faster')).toBe('CUDA')
      expect(await described('Compatible')).toBe('Vulkan')
    })

    it('says only CUDA while it updates, whatever the size', async () => {
      show({ cuda: 'updating', cudaBytes: bytes, engineSettings: { build: 'auto' } })
      await card()

      expect(await described('Faster')).toBe('CUDA')
    })
  })

  it('shows a failed download’s error, with Compatible chosen and Try again', async () => {
    const { coreHttp } = show({
      engineSettings: { build: 'auto' },
      downloads: [download('error', { bytes: 10, error: 'The connection dropped.' })]
    })
    await card()

    expect(await screen.findByRole('alert')).toHaveTextContent('The connection dropped.')
    expect(engine()).toHaveTextContent('Compatible')

    fireEvent.click(screen.getByRole('button', { name: 'Resume the faster engine' }))
    await waitFor(() => expect(writes(coreHttp, 'POST', '/api/downloads/engine-cuda/resume')).toBe(1))
    expect(builds(coreHttp)).toEqual([])
  })

  it('picking Faster with a failed download resumes it instead of starting another', async () => {
    const { coreHttp } = show({ downloads: [download('error', { error: 'x' })] })
    await card()

    await pick('Faster')

    await waitFor(() => expect(builds(coreHttp)).toEqual(['auto']))
    expect(writes(coreHttp, 'POST', '/api/downloads/engine-cuda/resume')).toBe(1)
    expect(writes(coreHttp, 'POST', '/api/downloads')).toBe(0)
  })

  it('picking Compatible writes build bundled and cancels a running download', async () => {
    const { coreHttp } = show({
      engineSettings: { build: 'auto' },
      downloads: [download('downloading', { bytes: 5 })]
    })
    await card()
    await waitFor(() => expect(engine()).toHaveTextContent('Faster'))

    await pick('Compatible')

    await waitFor(() => expect(builds(coreHttp)).toEqual(['bundled']))
    await waitFor(() => expect(writes(coreHttp, 'DELETE', '/api/downloads/engine-cuda')).toBe(1))
  })

  it('picking Faster with CUDA ready and build bundled writes build auto and downloads nothing', async () => {
    const { coreHttp } = show({ cuda: 'ready', engineSettings: { build: 'bundled' } })
    await card()

    await pick('Faster')

    await waitFor(() => expect(builds(coreHttp)).toEqual(['auto']))
    expect(writes(coreHttp, 'POST', '/api/downloads')).toBe(0)
  })

  it('adds up what a ready model holds', async () => {
    show({ models: [model('ready', 'Qwen3-8B', 4)] })
    const group = await card()

    expect(await within(group).findByText('Qwen3-8B')).toBeInTheDocument()
    expect(within(group).getByText('4.0 GB')).toBeInTheDocument()
    expect(within(group).getByRole('img')).toHaveAccessibleName(
      'Model 4.0 GB, other apps 0.0 GB, free 8.0 GB of 12 GB'
    )
  })

  it('names the chat model and counts the others when an embedding model holds memory too', async () => {
    show({
      models: [{ ...model('ready', 'Nomic', 1), kind: 'embedding' }, model('ready', 'Qwen3-8B', 4)]
    })
    const group = await card()

    expect(await within(group).findByText('Qwen3-8B + 1')).toBeInTheDocument()
    expect(within(group).getByText('5.0 GB')).toBeInTheDocument()
  })

  it('names an embedding model that is alone', async () => {
    show({ models: [{ ...model('ready', 'Nomic', 1), kind: 'embedding' }] })
    const group = await card()

    expect(await within(group).findByText('Nomic')).toBeInTheDocument()
  })

  it('hides the line while a model loads', async () => {
    show({ models: [model('loading', 'Qwen3-8B', 4)] })
    const group = await card()

    expect(within(group).getByRole('img').closest('.invisible')).not.toBeNull()
  })

  it('shows why an engine write failed', async () => {
    const { coreHttp } = show({ cuda: 'ready', engineSettings: { build: 'bundled' } })
    coreHttp.answer(
      '/api/config/engine.llamaserver',
      { error: 'bad_request', message: 'The engine could not be saved.' },
      { method: 'PUT', status: 400 }
    )
    await card()

    await pick('Faster')

    expect(await screen.findByRole('alert')).toHaveTextContent('The engine could not be saved.')
  })
})

describe('the memory bar', () => {
  it('jumps while the first refresh is on its way and animates once it answered', async () => {
    let release = (): void => {}
    const opened = new Promise<void>((resolve) => {
      release = resolve
    })
    const rendered = renderWithStore(
      <Shell />,
      {},
      { coreState: ready, engines: { cuda: 'none' }, models: [] }
    )
    // The settings asked for before core's connection arrived stay unanswered; the welcome page used to read them.
    await rendered.store.dispatch(
      coreApi.endpoints.getConfigProviderLlamacpp.initiate(undefined, { forceRefetch: true })
    )
    const original = rendered.coreHttp.fetch
    vi.stubGlobal('fetch', (async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url).pathname === '/api/hardware/refresh') await opened
      return original(input, init)
    }) as typeof fetch)
    rendered.coreHttp.answer('/api/hardware/refresh', exampleHardware, { method: 'POST' })
    act(() => {
      rendered.store.dispatch(settingsOpened({ section: 'models' }))
    })
    await card()
    const segments = (): Element[] => Array.from(screen.getByRole('img', { name: /^Model / }).children)

    expect(segments()).toHaveLength(3)
    segments().forEach((segment) => expect(segment).not.toHaveAttribute('data-slide'))
    // The stored numbers may be stale: hidden, their space kept, until the measurement answered.
    expect(screen.getByRole('img', { name: /^Model / }).closest('.invisible')).not.toBeNull()
    release()

    await waitFor(() => segments().forEach((segment) => expect(segment).toHaveAttribute('data-slide')))
    expect(screen.getByRole('img', { name: /^Model / }).closest('.invisible')).toBeNull()
  })
})

describe('useFreshHardware', () => {
  const refreshes = (http: FakeCoreHttp): number => writes(http, 'POST', '/api/hardware/refresh')
  const reads = (http: FakeCoreHttp): number =>
    http.requests.filter(
      (request) => request.method === 'GET' && new URL(request.url).pathname === '/api/hardware'
    ).length
  const advance = async (ms: number): Promise<void> => {
    await act(() => vi.advanceTimersByTimeAsync(ms))
  }
  // Before the card shows, so that its polling timer is a fake one; the clock still moves, which `findBy` needs.
  const fakeClock = (): void => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  }

  it('asks for fresh numbers once when the section opens', async () => {
    const { coreHttp } = show()
    await card()

    await waitFor(() => expect(refreshes(coreHttp)).toBe(1))
  })

  it('refreshes 1 s after a model turns ready, not before', async () => {
    const { coreHttp, core } = show({ models: [model('stopped')] })
    await card()
    await waitFor(() => expect(refreshes(coreHttp)).toBe(1))
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    await act(() => vi.advanceTimersByTimeAsync(5000))

    core.emitModels([model('ready')])
    await act(() => vi.advanceTimersByTimeAsync(900))
    expect(refreshes(coreHttp)).toBe(1)
    await act(() => vi.advanceTimersByTimeAsync(200))

    expect(refreshes(coreHttp)).toBe(2)
  })

  it('refreshes again for a model that settles 1.1 s after the last one', async () => {
    const { coreHttp, core } = show({ models: [model('stopped', 'a'), model('stopped', 'b')] })
    await card()
    await waitFor(() => expect(refreshes(coreHttp)).toBe(1))
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })

    core.emitModels([model('ready', 'a'), model('stopped', 'b')])
    await act(async () => {})
    await advance(1100)
    expect(refreshes(coreHttp)).toBe(2)
    core.emitModels([model('ready', 'a'), model('ready', 'b')])
    await act(async () => {})
    await advance(1100)

    expect(refreshes(coreHttp)).toBe(3)
  })

  it('shares one refresh between models that settle within the same second', async () => {
    const { coreHttp, core } = show({ models: [model('stopped', 'a'), model('stopped', 'b')] })
    await card()
    await waitFor(() => expect(refreshes(coreHttp)).toBe(1))
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })

    core.emitModels([model('ready', 'a'), model('stopped', 'b')])
    await act(async () => {})
    await advance(500)
    core.emitModels([model('ready', 'a'), model('ready', 'b')])
    await act(async () => {})
    await advance(2000)

    expect(refreshes(coreHttp)).toBe(2)
  })

  it('reads the hardware every 3 s, also while the window has no focus', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    fakeClock()
    const { coreHttp } = show()
    await card()
    await waitFor(() => expect(refreshes(coreHttp)).toBe(1))
    act(() => {
      window.dispatchEvent(new Event('blur'))
    })
    const before = reads(coreHttp)

    await advance(3000)
    expect(reads(coreHttp)).toBe(before + 1)
    await advance(3000)
    expect(reads(coreHttp)).toBe(before + 2)
  })

  it('stops reading once Settings is closed', async () => {
    fakeClock()
    const { coreHttp, store } = show()
    await card()
    await waitFor(() => expect(refreshes(coreHttp)).toBe(1))
    const open = reads(coreHttp)
    await advance(3000)
    expect(reads(coreHttp)).toBe(open + 1)
    act(() => {
      store.dispatch(settingsClosed())
    })
    const closed = reads(coreHttp)

    await advance(10000)
    expect(reads(coreHttp)).toBe(closed)
  })

  it('shows the memory other programs take after the next poll', async () => {
    fakeClock()
    const { coreHttp } = show()
    await card()
    await screen.findByRole('img', { name: /other apps 1\.0 GB/ })
    coreHttp.answer('/api/hardware', {
      ...exampleHardware,
      gpu: { ...exampleHardware.gpu, freeBytes: 8 * gib }
    })

    await advance(3000)
    expect(await screen.findByRole('img', { name: /other apps 4\.0 GB/ })).toBeInTheDocument()
  })
})
