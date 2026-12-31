import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Shell } from '@app/shell/Shell'
import { coreWrites, type FakeCoreHttp } from '../../../fakeCoreHttp'
import { exampleCatalogEntry, exampleConnection, renderWithStore } from '../../../renderWithStore'
import { layoutRoom } from './layoutRoom'
import { choose } from './openModelsSection'
import { settingsOpened } from '@app/store/uiSlice'
import type { Repo } from '@app/core/generated'
import type { DownloadItem } from '@app/core/types'
import type { CatalogEntry, CatalogView } from '@app/features/models/catalogView'

const GB = 1024 ** 3

/** The writes that change something; the GPU card's refresh of the hardware numbers is not about the catalog. */
const writes = (http: FakeCoreHttp): ReturnType<typeof coreWrites> =>
  coreWrites(http).filter((write) => write.path !== '/api/hardware/refresh')
const ready = { status: 'ready', port: 1234, version: '1', connection: exampleConnection } as const

const entry = (patch: Partial<CatalogEntry>): CatalogEntry => ({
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
  diskShortBytes: 0,
  ...patch
})
const qwen = entry({})
const huge = entry({
  id: 'big-70b',
  name: 'Big 70B',
  sizeBytes: 40 * GB,
  fit: 'tooBig',
  tags: ['chat', 'large']
})
const full = entry({ id: 'mid-14b', name: 'Mid 14B', sizeBytes: 9 * GB, diskShortBytes: 2 * GB })
const have = entry({ id: 'small-3b', name: 'Small 3B', sizeBytes: 2 * GB, fit: 'slower', installed: true })
const mid6 = entry({ id: 'mid-6b', name: 'Mid 6B', needsGB: 6, sizeBytes: 3 * GB })
const small4 = entry({ id: 'small-4b', name: 'Small 4B', needsGB: 4, sizeBytes: 1 * GB })

const catalog = (...entries: CatalogEntry[]): CatalogView => ({
  entries,
  diskFreeBytes: 100 * GB,
  recommended: qwen.id
})

/** The Get more models page: the Settings region named by its title. */
const panel = (dialog: HTMLElement): Promise<HTMLElement> =>
  within(dialog).findByRole('region', { name: 'Get more models' })

/** Settings on Models, on its Get more models page; `dialog` is the Settings dialog. */
async function openDialog(
  view: CatalogView,
  downloads: DownloadItem[] = []
): Promise<ReturnType<typeof renderWithStore> & { dialog: HTMLElement }> {
  const rendered = renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog: view, downloads } })
  act(() => {
    rendered.store.dispatch(settingsOpened({ section: 'models', page: 'more' }))
  })
  const dialog = await screen.findByRole('dialog', { name: 'Settings' })
  return { ...rendered, dialog }
}

describe('Get more models', () => {
  it('lists each model with tags, size and its word, with no fit words, and downloads one', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen, huge, full, have, mid6, small4))

    await within(dialog).findByText('Qwen3 8B')
    expect(within(dialog).getByText('Smartest')).toBeInTheDocument()
    expect(within(dialog).getByText('Balanced')).toBeInTheDocument()
    expect(within(dialog).getByText('Fastest')).toBeInTheDocument()
    expect(within(dialog).queryByText('Recommended')).not.toBeInTheDocument()
    expect(within(dialog).getByText('Large')).toBeInTheDocument()
    expect(within(dialog).getByText('5.0 GB')).toBeInTheDocument()
    expect(within(dialog).getByText('Installed')).toBeInTheDocument()
    expect(within(dialog).queryByText(/^(Fits|Slower|Too big)$/)).not.toBeInTheDocument()
    expect(within(dialog).queryByText(/Good all-round answers/)).not.toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Download Qwen3 8B' }))
    await waitFor(() =>
      expect(writes(coreHttp)).toEqual([
        { method: 'POST', path: '/api/downloads', body: { catalogId: 'qwen3-8b' } }
      ])
    )
  })

  it('gives no word to the only model offered', async () => {
    const { dialog } = await openDialog(catalog(qwen))

    await within(dialog).findByText('Qwen3 8B')
    expect(within(dialog).queryByText(/^(Smartest|Balanced|Fastest)$/)).not.toBeInTheDocument()
  })

  it('tags an embedding model and gives it no word', async () => {
    const embedder = entry({
      id: 'embed-small',
      name: 'Embed Small',
      tags: ['embedding'],
      needsGB: 2,
      sizeBytes: 0.6 * GB
    })
    const { dialog } = await openDialog(catalog(qwen, mid6, small4, embedder))

    const name = await within(dialog).findByText('Embed Small')
    const row = within(dialog)
      .getAllByRole('listitem')
      .find((item) => item.contains(name))!
    expect(within(row).getByText('Embedding')).toBeInTheDocument()
    expect(within(row).queryByText(/Smartest|Balanced|Fastest/)).not.toBeInTheDocument()
    expect(within(dialog).getByText('Fastest')).toBeInTheDocument()
  })

  it("shows core's reason when it refuses a download", async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen))
    coreHttp.respond('POST', '/api/downloads', () => ({
      status: 409,
      body: { error: 'not_enough_space', message: 'Not enough free space for Qwen3 8B.' }
    }))

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Download Qwen3 8B' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Not enough free space for Qwen3 8B.')
  })

  it('asks before downloading a model that is too big for the PC', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen, huge))

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Download Big 70B' }))
    expect(writes(coreHttp)).toEqual([])
    expect(within(dialog).getByText(/too big for your PC/i)).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Download anyway' }))
    await waitFor(() =>
      expect(writes(coreHttp)).toEqual([
        { method: 'POST', path: '/api/downloads', body: { catalogId: 'big-70b' } }
      ])
    )
  })

  it("can't download a model the disk has no room for", async () => {
    const { dialog } = await openDialog(catalog(qwen, full))

    expect(await within(dialog).findByRole('button', { name: 'Download Mid 14B' })).toBeDisabled()
    expect(within(dialog).getByText(/about 2\.0 GB more is needed/)).toBeInTheDocument()
  })

  it('shows the bar and the speed of a downloading row, and Pause sends the pause', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen), [
      {
        id: qwen.id,
        name: 'qwen3-8b.gguf',
        state: 'downloading',
        bytes: 2.1 * GB,
        total: 5 * GB,
        speed: 38 * 1024 ** 2
      }
    ])

    expect(await within(await panel(dialog)).findByText('42%')).toHaveAttribute(
      'title',
      '2.1 of 5.0 GB · 38 MB/s'
    )
    expect(
      within(await panel(dialog)).getByRole('progressbar', { name: 'Download progress' })
    ).toBeInTheDocument()
    fireEvent.click(within(await panel(dialog)).getByRole('button', { name: 'Pause Qwen3 8B' }))
    await waitFor(() =>
      expect(writes(coreHttp)).toEqual([
        { method: 'POST', path: '/api/downloads/qwen3-8b/pause', body: undefined }
      ])
    )
  })

  it('offers Resume and Cancel for a paused row, and neither while verifying', async () => {
    const { setup, dialog } = await openDialog(catalog(qwen), [
      { id: qwen.id, name: 'qwen3-8b.gguf', state: 'downloading', bytes: 1 * GB, total: 5 * GB, speed: 0 }
    ])

    await within(await panel(dialog)).findByText('20%')
    // A queue that starts paused opens the resume dialog; a download that pauses in this run does not.
    setup.emitDownloads([
      { id: qwen.id, name: 'qwen3-8b.gguf', state: 'paused', bytes: 1 * GB, total: 5 * GB, speed: 0 }
    ])
    expect(await within(await panel(dialog)).findByRole('progressbar')).toHaveAttribute('aria-valuenow', '20')
    expect(
      await within(await panel(dialog)).findByRole('button', { name: 'Resume Qwen3 8B' })
    ).toBeInTheDocument()
    expect(within(await panel(dialog)).getByRole('button', { name: 'Cancel Qwen3 8B' })).toBeInTheDocument()

    setup.emitDownloads([
      { id: qwen.id, name: 'qwen3-8b.gguf', state: 'verifying', bytes: 5 * GB, total: 5 * GB, speed: 0 }
    ])
    expect(await within(await panel(dialog)).findByText('Checking…')).toBeInTheDocument()
    expect(
      within(await panel(dialog)).queryByRole('button', { name: 'Resume Qwen3 8B' })
    ).not.toBeInTheDocument()
    expect(
      within(await panel(dialog)).queryByRole('button', { name: 'Cancel Qwen3 8B' })
    ).not.toBeInTheDocument()
  })

  it('cancels a model being downloaded', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen), [
      { id: qwen.id, name: 'qwen3-8b.gguf', state: 'downloading', bytes: 1 * GB, total: 5 * GB, speed: 0 }
    ])

    expect(await within(await panel(dialog)).findByText('20%')).toBeInTheDocument()
    fireEvent.click(within(await panel(dialog)).getByRole('button', { name: 'Cancel Qwen3 8B' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete it' }))
    await waitFor(() =>
      expect(writes(coreHttp)).toEqual([
        { method: 'DELETE', path: '/api/downloads/qwen3-8b', body: undefined }
      ])
    )
  })

  it('closes an open too big question when Cancel asks on another row', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen, huge), [
      { id: qwen.id, name: 'qwen3-8b.gguf', state: 'downloading', bytes: 1 * GB, total: 5 * GB, speed: 0 }
    ])
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Download Big 70B' }))
    expect(within(dialog).getByText(/too big for your PC/i)).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel Qwen3 8B' }))

    expect(within(dialog).getByText('Cancel and delete the 1.0 GB already downloaded?')).toBeInTheDocument()
    expect(within(dialog).queryByText(/too big for your PC/i)).not.toBeInTheDocument()
    expect(writes(coreHttp)).toEqual([])
  })

  it('resumes a download that paused in this run', async () => {
    const { coreHttp, setup, dialog } = await openDialog(catalog(qwen), [
      { id: qwen.id, name: 'qwen3-8b.gguf', state: 'downloading', bytes: 1 * GB, total: 5 * GB, speed: 0 }
    ])
    await within(await panel(dialog)).findByText('20%')

    setup.emitDownloads([
      { id: qwen.id, name: 'qwen3-8b.gguf', state: 'paused', bytes: 1 * GB, total: 5 * GB, speed: 0 }
    ])
    fireEvent.click(await within(await panel(dialog)).findByRole('button', { name: 'Resume Qwen3 8B' }))

    await waitFor(() =>
      expect(writes(coreHttp)).toEqual([
        { method: 'POST', path: '/api/downloads/qwen3-8b/resume', body: undefined }
      ])
    )
  })

  it('shows Waiting… with Pause and Cancel for a queued row', async () => {
    const { dialog } = await openDialog(catalog(qwen), [
      { id: qwen.id, name: 'qwen3-8b.gguf', state: 'queued', bytes: 0, total: 5 * GB, speed: 0 }
    ])

    expect(await within(await panel(dialog)).findByText('Waiting…')).toBeInTheDocument()
    expect(within(await panel(dialog)).getByRole('button', { name: 'Pause Qwen3 8B' })).toBeInTheDocument()
    expect(within(await panel(dialog)).getByRole('button', { name: 'Cancel Qwen3 8B' })).toBeInTheDocument()
  })

  it('says Stopped with the reason for a download that failed, and Try again resumes it', async () => {
    const { coreHttp, setup, dialog } = await openDialog(catalog(qwen), [
      { id: qwen.id, name: 'qwen3-8b.gguf', state: 'downloading', bytes: 1 * GB, total: 5 * GB, speed: 0 }
    ])
    await within(await panel(dialog)).findByText('20%')

    setup.emitDownloads([
      {
        id: qwen.id,
        name: 'qwen3-8b.gguf',
        state: 'error',
        bytes: 1 * GB,
        total: 5 * GB,
        speed: 0,
        error: 'disk full'
      }
    ])

    expect(await within(await panel(dialog)).findByText('Stopped')).toBeInTheDocument()
    expect(within(await panel(dialog)).getByRole('alert')).toHaveTextContent(
      'The download stopped: disk full'
    )
    fireEvent.click(within(await panel(dialog)).getByRole('button', { name: 'Resume Qwen3 8B' }))
    await waitFor(() =>
      expect(writes(coreHttp)).toEqual([
        { method: 'POST', path: '/api/downloads/qwen3-8b/resume', body: undefined }
      ])
    )
  })

  it('closes the question on Not now, downloads nothing and gives the focus back to Download', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen, huge))

    const download = await within(dialog).findByRole('button', { name: 'Download Big 70B' })
    fireEvent.click(download)
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Not now' }))

    expect(writes(coreHttp)).toEqual([])
    await waitFor(() => expect(download).toHaveFocus())
    await waitFor(() => expect(within(dialog).queryByText(/too big for your PC/i)).not.toBeInTheDocument())
  })

  it('asks about one model at a time: another Download closes the open question', async () => {
    const other = { ...huge, id: 'other-90b', name: 'Other 90B' }
    const { coreHttp, dialog } = await openDialog(catalog(qwen, huge, other))
    const line = (name: string): HTMLElement =>
      within(dialog)
        .getByRole('button', { name: `Download ${name}` })
        .closest('li')!
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Download Big 70B' }))
    expect(within(line('Big 70B')).getByRole('alert')).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Download Other 90B' }))

    expect(within(line('Other 90B')).getByRole('alert')).toBeInTheDocument()
    await waitFor(() => expect(within(line('Big 70B')).queryByRole('alert')).not.toBeInTheDocument())
    expect(writes(coreHttp)).toEqual([])
  })

  it("opens Settings on the Get more models page from the welcome card's See other models", async () => {
    renderWithStore(<Shell />, {}, { coreState: ready, setup: { catalog: catalog(qwen) } })

    fireEvent.click(await screen.findByRole('button', { name: 'See other models' }))

    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    expect(within(dialog).getByRole('heading', { level: 2, name: 'Get more models' })).toBeInTheDocument()
    expect(await within(dialog).findByText('Qwen3 8B')).toBeInTheDocument()
  })
})

describe('Get more models: pages of suggestions', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })
  const eight = (): CatalogEntry[] =>
    Array.from({ length: 8 }, (_, i) => entry({ id: `m${i + 1}`, name: `Model ${i + 1}` }))
  const pager = (dialog: HTMLElement): HTMLElement =>
    within(dialog).getByRole('navigation', { name: 'Pages' })

  it('shows as many models as fit and turns the page with Next', async () => {
    layoutRoom(286)
    const { dialog } = await openDialog(catalog(...eight()))

    expect(await within(dialog).findByText('1–5 of 8')).toBeInTheDocument()
    expect(within(dialog).queryByText('Model 6')).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next page' }))

    expect(await within(dialog).findByText('6–8 of 8')).toBeInTheDocument()
    expect(within(dialog).getByText('Model 6')).toBeInTheDocument()
    expect(within(dialog).getByText('Model 8')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Next page' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Previous page' })).toHaveFocus()
  })

  it('shows all eight with no pager when the room is enough', async () => {
    layoutRoom(386)
    const { dialog } = await openDialog(catalog(...eight()))

    expect(await within(dialog).findByText('Model 8')).toBeInTheDocument()
    expect(within(dialog).queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument()
  })

  it('keeps the row of the page when the dialog is resized, and returns to the page', async () => {
    layoutRoom(286)
    const { dialog } = await openDialog(catalog(...eight()))
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Next page' }))
    await within(dialog).findByText('6–8 of 8')

    layoutRoom(200)
    expect(await within(dialog).findByText('4–6 of 8')).toBeInTheDocument()
    expect(within(dialog).getByText('Model 6')).toBeInTheDocument()
    expect(pager(dialog)).toBeInTheDocument()

    layoutRoom(286)
    expect(await within(dialog).findByText('6–8 of 8')).toBeInTheDocument()
  })

  it('says how much room the disk has, in whole gigabytes from 10 GB up', async () => {
    const { dialog } = await openDialog(catalog(qwen))

    expect(await within(dialog).findByRole('heading', { name: 'Suggested for this PC' })).toBeInTheDocument()
    expect(within(dialog).getByText('100 GB free')).toBeInTheDocument()
  })

  it('says 9.4 GB free below 10 GB, and nothing when the room is unknown', async () => {
    const small = await openDialog({ ...catalog(qwen), diskFreeBytes: 9.4 * GB })
    expect(await within(small.dialog).findByText('9.4 GB free')).toBeInTheDocument()
    small.unmount()

    const unknown = await openDialog({ ...catalog(qwen), diskFreeBytes: null })
    await within(unknown.dialog).findByText('Qwen3 8B')
    expect(within(unknown.dialog).queryByText(/free$/)).not.toBeInTheDocument()
  })
})

const repo = (patch: Partial<Repo> = {}): Repo => ({
  id: 'unsloth/Qwen3-Coder-GGUF',
  owner: 'unsloth',
  name: 'Qwen3-Coder-GGUF',
  tags: ['Code'],
  downloads: 1_400_000,
  likes: 230,
  updatedAt: '2026-11-10T12:00:00Z',
  quants: 3,
  gated: false,
  ...patch
})

const searchRequests = (http: FakeCoreHttp): URL[] =>
  http.requests.map((request) => new URL(request.url)).filter((url) => url.pathname === '/api/hf/search')

async function search(dialog: HTMLElement, text: string): Promise<HTMLElement> {
  const field = await within(dialog).findByRole('searchbox', { name: 'Search Hugging Face' })
  fireEvent.change(field, { target: { value: text } })
  return field
}

describe('Get more models: searching Hugging Face', () => {
  const asked = (http: FakeCoreHttp): (string | null)[] =>
    searchRequests(http).map((url) => url.searchParams.get('q'))
  const wait = async (ms: number): Promise<void> => {
    await act(() => vi.advanceTimersByTimeAsync(ms))
  }
  /** Types into the field; synchronous, as findBy would wait on the faked timers. */
  function type(dialog: HTMLElement, text: string): HTMLElement {
    const field = within(dialog).getByRole('searchbox', { name: 'Search Hugging Face' })
    fireEvent.change(field, { target: { value: text } })
    return field
  }
  /** The dialog with the field found, and timers faked from here on; each case ends with vi.useRealTimers(). */
  async function typing(): Promise<Awaited<ReturnType<typeof openDialog>>> {
    const opened = await openDialog(catalog(qwen))
    await within(opened.dialog).findByRole('searchbox', { name: 'Search Hugging Face' })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    return opened
  }

  it('sends nothing at 399 ms after the last key, and the query at 400 ms', async () => {
    const { coreHttp, dialog } = await typing()
    try {
      coreHttp.answer('/api/hf/search', { repos: [repo()] })

      type(dialog, 'qwen coder')
      await wait(399)
      expect(searchRequests(coreHttp)).toHaveLength(0)
      await wait(1)
      expect(asked(coreHttp)).toEqual(['qwen coder'])
    } finally {
      vi.useRealTimers()
    }
    await within(dialog).findByText('Qwen3-Coder-GGUF')
  })

  it('sends one request for keys typed 100 ms apart', async () => {
    const { coreHttp, dialog } = await typing()
    try {
      coreHttp.answer('/api/hf/search', { repos: [repo()] })

      for (const text of ['q', 'qw', 'qwe', 'qwen']) {
        type(dialog, text)
        await wait(100)
      }
      await wait(400)
      expect(asked(coreHttp)).toEqual(['qwen'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('searches at once on Enter, and the pending timer then sends nothing more', async () => {
    const { coreHttp, dialog } = await typing()
    try {
      coreHttp.answer('/api/hf/search', { repos: [repo()] })

      fireEvent.submit(type(dialog, 'qwen'))
      await wait(0)
      expect(asked(coreHttp)).toEqual(['qwen'])
      await wait(1000)
      expect(asked(coreHttp)).toEqual(['qwen'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends nothing for a single character', async () => {
    const { coreHttp, dialog } = await typing()
    try {
      fireEvent.submit(type(dialog, ' q '))
      await wait(1000)

      expect(searchRequests(coreHttp)).toHaveLength(0)
      expect(within(dialog).getByText('Suggested for this PC')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends nothing when the field is cleared before the pause, and shows Suggested', async () => {
    const { coreHttp, dialog } = await typing()
    try {
      const field = type(dialog, 'qwen')
      await wait(200)
      fireEvent.change(field, { target: { value: '' } })
      await wait(1000)

      expect(searchRequests(coreHttp)).toHaveLength(0)
      expect(within(dialog).getByText('Suggested for this PC')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends nothing when Escape comes before the pause', async () => {
    const { coreHttp, dialog } = await typing()
    try {
      coreHttp.answer('/api/hf/search', { repos: [repo()] })
      const field = type(dialog, 'qwen')
      await wait(400)
      expect(asked(coreHttp)).toEqual(['qwen'])

      type(dialog, 'llama')
      await wait(200)
      fireEvent.keyDown(field, { key: 'Escape' })
      await wait(1000)

      expect(asked(coreHttp)).toEqual(['qwen'])
      expect(field).toHaveValue('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows Searching… and not the old repos for a new query until its answer is read', async () => {
    const { coreHttp, dialog } = await typing()
    try {
      coreHttp.answer('/api/hf/search', { repos: [repo()] })
      type(dialog, 'qwen')
      await wait(400)
    } finally {
      vi.useRealTimers()
    }
    await within(dialog).findByText('Qwen3-Coder-GGUF')

    coreHttp.answer('/api/hf/search', {
      repos: [repo({ id: 'meta/Llama-GGUF', owner: 'meta', name: 'Llama-GGUF' })]
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      type(dialog, 'llama')
      // Synchronously: the debounce fires and the search starts, but no promise runs before the checks, so the
      // fake's answer can't arrive first (the async advance let it, on a fast run).
      act(() => {
        vi.advanceTimersByTime(400)
      })
      expect(within(dialog).getByText('Searching…')).toBeInTheDocument()
      expect(within(dialog).queryByText('Qwen3-Coder-GGUF')).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('has no note about where the search goes', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen))
    coreHttp.answer('/api/hf/search', { repos: [repo()] })
    await within(dialog).findByRole('searchbox', { name: 'Search Hugging Face' })
    expect(within(dialog).queryByText(/Nothing else leaves your PC/)).not.toBeInTheDocument()

    fireEvent.submit(await search(dialog, 'qwen'))
    await within(dialog).findByText('Qwen3-Coder-GGUF')

    expect(within(dialog).queryByText(/Nothing else leaves your PC/)).not.toBeInTheDocument()
  })

  it('clears the box on Escape before the pause and keeps the dialog open, sending nothing', async () => {
    const { coreHttp, dialog } = await typing()
    try {
      const field = type(dialog, 'qwen')
      fireEvent.keyDown(field, { key: 'Escape' })
      await wait(1000)

      expect(field).toHaveValue('')
      expect(searchRequests(coreHttp)).toHaveLength(0)
      expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('closes the dialog on Escape in an empty box', async () => {
    const { dialog } = await openDialog(catalog(qwen))
    const field = await within(dialog).findByRole('searchbox', { name: 'Search Hugging Face' })

    fireEvent.keyDown(field, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).not.toBeInTheDocument())
  })

  it('shows each repo with its counts and age, under the Results heading', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-24T12:00:00Z'))
    try {
      const { coreHttp, dialog } = await openDialog(catalog(qwen))
      coreHttp.answer('/api/hf/search', {
        repos: [
          repo(),
          repo({ id: 'a/b', owner: 'a', name: 'b' }),
          repo({ id: 'c/d', owner: 'c', name: 'd' })
        ]
      })

      fireEvent.submit(await search(dialog, 'qwen'))

      await within(dialog).findByText('Qwen3-Coder-GGUF')
      expect(within(dialog).getByRole('heading', { name: 'Results' })).toBeInTheDocument()
      expect(within(dialog).getByText('Qwen3-Coder-GGUF')).toBeInTheDocument()
      expect(within(dialog).getAllByText('Code')).toHaveLength(3)
      expect(
        within(dialog).getByText('unsloth · 3 quants · 1.4M downloads · 230 likes · 2 weeks ago')
      ).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('marks a gated repo in its button name and leaves an open one alone', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen))
    coreHttp.answer('/api/hf/search', {
      repos: [repo({ gated: true }), repo({ id: 'a/b', owner: 'a', name: 'b', gated: false })]
    })

    fireEvent.submit(await search(dialog, 'qwen'))

    expect(
      await within(dialog).findByRole('button', { name: 'Files in unsloth/Qwen3-Coder-GGUF, gated' })
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Files in a/b' })).toBeInTheDocument()
  })

  it('says when Hugging Face could not be reached, and asks again on Enter', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen))
    coreHttp.answer(
      '/api/hf/search',
      { error: 'hf_unreachable', message: 'Hugging Face did not answer.' },
      { status: 502 }
    )

    const field = await search(dialog, 'qwen')
    fireEvent.submit(field)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      "Hugging Face couldn't be reached. Check your connection and press Enter to try again."
    )
    expect(searchRequests(coreHttp)).toHaveLength(1)

    fireEvent.submit(field)
    await waitFor(() => expect(searchRequests(coreHttp)).toHaveLength(2))
  })

  it('says when nothing matches', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen))
    coreHttp.answer('/api/hf/search', { repos: [] })

    fireEvent.submit(await search(dialog, 'zzz'))

    expect(await within(dialog).findByText('No GGUF models match “zzz”')).toBeInTheDocument()
  })

  it('returns to Suggested on Escape in the field and keeps Settings open', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen))
    coreHttp.answer('/api/hf/search', { repos: [repo()] })
    const field = await search(dialog, 'qwen')
    fireEvent.submit(field)
    await within(dialog).findByText('Qwen3-Coder-GGUF')

    fireEvent.keyDown(field, { key: 'Escape' })

    expect(await within(dialog).findByText('Qwen3 8B')).toBeInTheDocument()
    expect(field).toHaveValue('')
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
  })

  it('returns to Suggested when the field is cleared', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen))
    coreHttp.answer('/api/hf/search', { repos: [repo()] })
    const field = await search(dialog, 'qwen')
    fireEvent.submit(field)
    await within(dialog).findByText('Qwen3-Coder-GGUF')

    fireEvent.change(field, { target: { value: '' } })

    expect(await within(dialog).findByText('Qwen3 8B')).toBeInTheDocument()
  })
})

describe('Get more models: pages of results', () => {
  /** Ten repos o/r<batch*10 + i> a batch; the third batch (2) is the last. `failing` answers batch 1 with a 502. */
  const state = { failing: false }
  function pages(http: FakeCoreHttp): void {
    state.failing = false
    http.respond('GET', '/api/hf/search', (call) => {
      const page = Number(new URL(call.url).searchParams.get('page') ?? '0')
      if (page === 1 && state.failing) {
        return { status: 502, body: { error: 'hf_unreachable', message: 'Hugging Face did not answer.' } }
      }
      const repos = Array.from({ length: 10 }, (_, i) => {
        const n = page * 10 + i + 1
        return repo({ id: `o/r${n}`, owner: 'o', name: `r${n}` })
      })
      return { body: { repos, page, hasMore: page < 2 } }
    })
  }
  afterEach(() => {
    vi.restoreAllMocks()
  })
  const pageParams = (http: FakeCoreHttp): (string | null)[] =>
    searchRequests(http).map((url) => url.searchParams.get('page'))
  const next = (dialog: HTMLElement): HTMLElement => within(dialog).getByRole('button', { name: 'Next page' })
  const previous = (dialog: HTMLElement): HTMLElement =>
    within(dialog).getByRole('button', { name: 'Previous page' })

  async function firstPage(): Promise<ReturnType<typeof openDialog> extends Promise<infer T> ? T : never> {
    const opened = await openDialog(catalog(qwen))
    pages(opened.coreHttp)
    fireEvent.submit(await search(opened.dialog, 'qwen'))
    await within(opened.dialog).findByText('Page 1')
    return opened
  }
  /** Holds back the answer to batch 1 until the returned function is called. */
  function holdBatchOne(http: FakeCoreHttp): () => void {
    const real = http.fetch
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input)
      if (!url.includes('/api/hf/search') || !url.includes('page=1')) return real(input, init)
      return held.then(() => real(input, init))
    })
    return release
  }

  it('reads Page 1 with Previous disabled and Next enabled; Next asks for batch 1 and keeps the focus', async () => {
    const { coreHttp, dialog } = await firstPage()
    expect(previous(dialog)).toBeDisabled()
    expect(next(dialog)).toBeEnabled()
    next(dialog).focus()

    fireEvent.click(next(dialog))

    expect(await within(dialog).findByText('Page 2')).toBeInTheDocument()
    expect(within(dialog).getByText('r11')).toBeInTheDocument()
    expect(pageParams(coreHttp)).toEqual(['0', '1'])
    expect(next(dialog)).toHaveFocus()
  })

  it('disables Next on the last page and focuses Previous, which asks for nothing', async () => {
    const { coreHttp, dialog } = await firstPage()
    fireEvent.click(next(dialog))
    await within(dialog).findByText('Page 2')
    next(dialog).focus()
    fireEvent.click(next(dialog))
    await within(dialog).findByText('Page 3')

    expect(next(dialog)).toBeDisabled()
    expect(previous(dialog)).toHaveFocus()
    fireEvent.click(previous(dialog))
    expect(await within(dialog).findByText('Page 2')).toBeInTheDocument()
    expect(pageParams(coreHttp)).toEqual(['0', '1', '2'])
  })

  it('asks for the next batch only when a page needs it', async () => {
    layoutRoom(222)
    const { coreHttp, dialog } = await firstPage()
    for (const page of ['Page 2', 'Page 3']) {
      fireEvent.click(next(dialog))
      await within(dialog).findByText(page)
    }
    expect(pageParams(coreHttp)).toEqual(['0'])

    fireEvent.click(next(dialog))

    expect(await within(dialog).findByText('Page 4')).toBeInTheDocument()
    expect(pageParams(coreHttp)).toEqual(['0', '1'])
    for (const name of ['r10', 'r11', 'r12']) expect(within(dialog).getByText(name)).toBeInTheDocument()
  })

  it('stays on the page with Next marked disabled while the next batch is on its way', async () => {
    const { coreHttp, dialog } = await firstPage()
    const release = holdBatchOne(coreHttp)

    fireEvent.click(next(dialog))

    await waitFor(() => expect(next(dialog)).toHaveAttribute('aria-disabled', 'true'))
    expect(within(dialog).getByText('r1')).toBeInTheDocument()
    release()
    expect(await within(dialog).findByText('Page 2')).toBeInTheDocument()
  })

  it('stays on the page it went back to when the batch arrives after Previous', async () => {
    layoutRoom(222)
    const { coreHttp, dialog } = await firstPage()
    for (const page of ['Page 2', 'Page 3']) {
      fireEvent.click(next(dialog))
      await within(dialog).findByText(page)
    }
    const release = holdBatchOne(coreHttp)
    fireEvent.click(next(dialog))
    await waitFor(() => expect(next(dialog)).toHaveAttribute('aria-disabled', 'true'))

    fireEvent.click(previous(dialog))
    expect(await within(dialog).findByText('Page 2')).toBeInTheDocument()
    release()
    await waitFor(() => expect(pageParams(coreHttp)).toEqual(['0', '1']))
    await waitFor(() => expect(next(dialog)).not.toHaveAttribute('aria-disabled'))

    expect(within(dialog).getByText('Page 2')).toBeInTheDocument()
  })

  it('keeps the page and says why when a later batch fails, and goes on when asked again', async () => {
    const { dialog } = await firstPage()
    state.failing = true

    fireEvent.click(next(dialog))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Hugging Face did not answer.')
    expect(within(dialog).getByText('r1')).toBeInTheDocument()
    expect(within(dialog).getByText('Page 1')).toBeInTheDocument()
    state.failing = false
    fireEvent.click(next(dialog))

    expect(await within(dialog).findByText('Page 2')).toBeInTheDocument()
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps the first row of the page through a resize and fills a short page by itself', async () => {
    layoutRoom(222)
    const { coreHttp, dialog } = await firstPage()
    for (const page of ['Page 2', 'Page 3']) {
      fireEvent.click(next(dialog))
      await within(dialog).findByText(page)
    }
    expect(within(dialog).getByText('r7')).toBeInTheDocument()

    layoutRoom(436)
    expect(await within(dialog).findByText('Page 1')).toBeInTheDocument()
    expect(within(dialog).getByText('r7')).toBeInTheDocument()
    expect(within(dialog).queryByText('r8')).not.toBeInTheDocument()

    layoutRoom(356)
    expect(await within(dialog).findByText('Page 2')).toBeInTheDocument()
    expect(await within(dialog).findByText('r12')).toBeInTheDocument()
    expect(within(dialog).getByText('r7')).toBeInTheDocument()
    expect(pageParams(coreHttp)).toEqual(['0', '1'])
  })

  it('turns to the page that holds the row it was heading for when the dialog is resized while a page loads', async () => {
    layoutRoom(222)
    const { coreHttp, dialog } = await firstPage()
    for (const page of ['Page 2', 'Page 3']) {
      fireEvent.click(next(dialog))
      await within(dialog).findByText(page)
    }
    const release = holdBatchOne(coreHttp)
    fireEvent.click(next(dialog))
    await waitFor(() => expect(next(dialog)).toHaveAttribute('aria-disabled', 'true'))

    layoutRoom(356)
    release()

    expect(await within(dialog).findByText('Page 2')).toBeInTheDocument()
    for (const name of ['r7', 'r8', 'r9', 'r10', 'r11', 'r12']) {
      expect(within(dialog).getByText(name)).toBeInTheDocument()
    }
  })

  it('starts a new query on page 1 and asks for its batch 0', async () => {
    const { coreHttp, dialog } = await firstPage()
    fireEvent.click(next(dialog))
    await within(dialog).findByText('Page 2')

    fireEvent.submit(await search(dialog, 'llama'))
    await within(dialog).findByText('Page 1')

    const last = searchRequests(coreHttp).at(-1)
    expect([last?.searchParams.get('q'), last?.searchParams.get('page')]).toEqual(['llama', '0'])
  })

  it('sorts by trending first, and a new sort asks again from page 1 and keeps the focus', async () => {
    const { coreHttp, dialog } = await firstPage()
    fireEvent.click(next(dialog))
    await within(dialog).findByText('Page 2')
    const sortBy = within(dialog).getByRole('combobox', { name: 'Sort by' })
    expect(sortBy).toHaveTextContent('Trending')

    fireEvent.click(sortBy)
    await choose('Newest')
    await within(dialog).findByText('Page 1')

    const sent = searchRequests(coreHttp).map((url) => [
      url.searchParams.get('sort'),
      url.searchParams.get('page')
    ])
    expect(sent[0]).toEqual(['trending', '0'])
    expect(sent.at(-1)).toEqual(['newest', '0'])
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Sort by' })).toHaveFocus())
  })

  it('shows no sort before a search', async () => {
    const { dialog } = await openDialog(catalog(qwen))
    await within(dialog).findByRole('searchbox', { name: 'Search Hugging Face' })
    expect(within(dialog).queryByRole('combobox', { name: 'Sort by' })).not.toBeInTheDocument()
  })

  it('closes a repo opened on a page after Next and Previous', async () => {
    const { dialog } = await firstPage()
    fireEvent.click(next(dialog))
    await within(dialog).findByText('Page 2')
    const files = within(dialog).getByRole('button', { name: 'Files in o/r11' })
    fireEvent.click(files)
    expect(files).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(previous(dialog))
    await within(dialog).findByText('Page 1')
    fireEvent.click(next(dialog))
    await within(dialog).findByText('Page 2')

    expect(within(dialog).getByRole('button', { name: 'Files in o/r11' })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
  })

  it('keeps one repo open at a time', async () => {
    const { dialog } = await firstPage()
    const first = within(dialog).getByRole('button', { name: 'Files in o/r1' })
    const second = within(dialog).getByRole('button', { name: 'Files in o/r2' })
    fireEvent.click(first)
    expect(first).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(second)

    expect(second).toHaveAttribute('aria-expanded', 'true')
    expect(first).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows no page navigation for a single page', async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen))
    coreHttp.answer('/api/hf/search', { repos: [repo()], page: 0, hasMore: false })

    fireEvent.submit(await search(dialog, 'qwen'))
    await within(dialog).findByText('Qwen3-Coder-GGUF')

    expect(within(dialog).queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument()
  })

  it("shows core's wait when Hugging Face is rate limited", async () => {
    const { coreHttp, dialog } = await openDialog(catalog(qwen))
    coreHttp.answer(
      '/api/hf/search',
      { error: 'hf_rate_limited', message: 'Hugging Face is busy. Try again in 12 seconds.' },
      { status: 429 }
    )

    fireEvent.submit(await search(dialog, 'qwen'))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Hugging Face is busy. Try again in 12 seconds.'
    )
  })
})

describe('Get more models: a list that can not be read', () => {
  async function openFailed(): Promise<ReturnType<typeof renderWithStore> & { dialog: HTMLElement }> {
    const rendered = renderWithStore(<Shell />, {}, { coreState: { status: 'starting' } })
    rendered.coreHttp.answer('/api/catalog', { error: 'internal', message: 'down' }, { status: 500 })
    rendered.core.emitState(ready)
    act(() => {
      rendered.store.dispatch(settingsOpened({ section: 'models', page: 'more' }))
    })
    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    // Before core is asked, the alert can show the failure of the query sent while it was starting.
    await waitFor(() =>
      expect(rendered.coreHttp.requests.some((request) => request.url.endsWith('/api/catalog'))).toBe(true)
    )
    await within(dialog).findByRole('alert')
    return { ...rendered, dialog }
  }

  it('says so in place of the loading text', async () => {
    const { dialog } = await openFailed()

    expect(within(dialog).getByRole('alert')).toHaveTextContent("Couldn't load the suggestions.")
    expect(within(dialog).queryByText('Loading the list…')).not.toBeInTheDocument()
  })

  it('shows the models after Try again, with the focus in the search box', async () => {
    const { coreHttp, dialog } = await openFailed()
    coreHttp.answer('/api/catalog', {
      entries: [exampleCatalogEntry({ id: qwen.id, name: qwen.name })],
      diskFreeBytes: 100 * GB,
      recommended: qwen.id
    })

    fireEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))

    expect(within(dialog).getByRole('searchbox', { name: 'Search Hugging Face' })).toHaveFocus()
    expect(await within(dialog).findByRole('button', { name: 'Download Qwen3 8B' })).toBeInTheDocument()
  })

  it('gives its place to the results of a search', async () => {
    const { coreHttp, dialog } = await openFailed()
    coreHttp.answer('/api/hf/search', { repos: [], page: 0, hasMore: false })

    const box = within(dialog).getByRole('searchbox', { name: 'Search Hugging Face' })
    fireEvent.change(box, { target: { value: 'qwen' } })
    fireEvent.submit(box)

    expect(await within(dialog).findByRole('heading', { name: 'Results' })).toBeInTheDocument()
    expect(within(dialog).queryByText("Couldn't load the suggestions.")).not.toBeInTheDocument()
  })
})
