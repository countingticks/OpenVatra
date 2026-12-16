import { act, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useSetup } from '@app/features/models/useSetup'
import type { HardwareReport } from '@app/core/types'
import {
  exampleCatalogEntry,
  exampleConnection,
  exampleHardware,
  renderWithStore
} from '../../../renderWithStore'

const running = {
  id: 'qwen3-4b',
  name: 'qwen3-4b.gguf',
  state: 'downloading',
  bytes: 1,
  total: 10,
  speed: 1
} as const
const ready = { status: 'ready', port: 1234, version: '1', connection: exampleConnection } as const

function Probe(): React.JSX.Element {
  const { hardware, catalog, downloads, refreshCatalog, failed, retry } = useSetup()
  return (
    <div>
      <p>{hardware ? `ram ${hardware.ramBytes}` : 'no hardware'}</p>
      <p>
        {catalog ? catalog.entries.map((entry) => `${entry.id} ${entry.sizeBytes}`).join(', ') : 'no catalog'}
      </p>
      <p>{downloads.map((item) => `${item.id} ${item.state}`).join(', ') || 'empty'}</p>
      <p>{failed ? 'failed' : 'not failed'}</p>
      <button onClick={refreshCatalog}>Refresh</button>
      <button onClick={retry}>Retry</button>
    </div>
  )
}

const catalogRequests = (requests: { url: string }[]): number =>
  requests.filter((request) => request.url.endsWith('/api/catalog')).length

describe('useSetup', () => {
  it('reads hardware and the catalog from core; a catalog entry is as big as its files together', async () => {
    const entry = exampleCatalogEntry({
      files: [
        { name: 'a.gguf', sha256: 'a'.repeat(64), sizeBytes: 1000 },
        { name: 'b.gguf', sha256: 'b'.repeat(64), sizeBytes: 234 }
      ]
    })
    renderWithStore(
      <Probe />,
      {},
      { setup: { catalog: { entries: [entry], diskFreeBytes: 7, recommended: null } } }
    )

    expect(await screen.findByText(`ram ${exampleHardware.ramBytes}`)).toBeInTheDocument()
    expect(await screen.findByText('qwen3-4b 1234')).toBeInTheDocument()
  })

  it('keeps the old hardware while core restarts, then shows the new answer', async () => {
    const { core, coreHttp } = renderWithStore(<Probe />)
    expect(await screen.findByText(`ram ${exampleHardware.ramBytes}`)).toBeInTheDocument()

    core.emitState({ status: 'starting' })
    expect(screen.getByText(`ram ${exampleHardware.ramBytes}`)).toBeInTheDocument()

    const other: HardwareReport = { gpu: null, ramBytes: 8 * 1024 ** 3 }
    coreHttp.answer('/api/hardware', other)
    core.emitState({ ...ready, connection: { ...exampleConnection, token: 'b'.repeat(64) } })

    expect(await screen.findByText(`ram ${other.ramBytes}`)).toBeInTheDocument()
  })

  it('follows the download queue core streams', async () => {
    const { setup } = renderWithStore(<Probe />, {}, { setup: { downloads: [running] } })
    expect(await screen.findByText('qwen3-4b downloading')).toBeInTheDocument()

    setup.emitDownloads([{ ...running, state: 'paused' }])

    expect(await screen.findByText('qwen3-4b paused')).toBeInTheDocument()
  })

  it('has an empty queue without a connection', async () => {
    renderWithStore(<Probe />, {}, { coreState: { status: 'starting' }, setup: { downloads: [running] } })

    expect(await screen.findByText('empty')).toBeInTheDocument()
  })

  it('reads the catalog again when a download turns done', async () => {
    const { setup, coreHttp } = renderWithStore(<Probe />, {}, { setup: { downloads: [running] } })
    await screen.findByText('qwen3-4b downloading')
    await vi.waitFor(() => expect(catalogRequests(coreHttp.requests)).toBe(1))

    setup.emitDownloads([{ ...running, state: 'done', bytes: 10 }])

    await vi.waitFor(() => expect(catalogRequests(coreHttp.requests)).toBe(2))
  })

  it('reads the catalog again on refreshCatalog', async () => {
    const { coreHttp } = renderWithStore(<Probe />)
    await vi.waitFor(() => expect(catalogRequests(coreHttp.requests)).toBe(1))

    act(() => screen.getByRole('button', { name: 'Refresh' }).click())

    await vi.waitFor(() => expect(catalogRequests(coreHttp.requests)).toBe(2))
  })

  describe('failed', () => {
    const good = { entries: [exampleCatalogEntry()], diskFreeBytes: null, recommended: null }
    const down = { status: 500, body: { error: { code: 'internal', message: 'down' } } }
    const retry = (): void => act(() => screen.getByRole('button', { name: 'Retry' }).click())

    it('is not failed before core is there', async () => {
      const { coreHttp } = renderWithStore(<Probe />, {}, { coreState: { status: 'starting' } })
      coreHttp.answer('/api/catalog', {}, { status: 500 })

      expect(await screen.findByText('not failed')).toBeInTheDocument()
      expect(screen.queryByText('failed')).not.toBeInTheDocument()
    })

    it.each([
      { path: '/api/catalog', fixed: good, shown: 'qwen3-4b 1024' },
      { path: '/api/hardware', fixed: { gpu: null, ramBytes: 77 }, shown: 'ram 77' }
    ])('is failed when $path answers 500, and Retry reads it again', async ({ path, fixed, shown }) => {
      const { core, coreHttp } = renderWithStore(<Probe />, {}, { coreState: { status: 'starting' } })
      coreHttp.answer(path, down.body, { status: down.status })
      core.emitState(ready)

      expect(await screen.findByText('failed')).toBeInTheDocument()

      coreHttp.answer(path, fixed)
      retry()

      expect(await screen.findByText(shown)).toBeInTheDocument()
      await vi.waitFor(() => expect(screen.getByText('not failed')).toBeInTheDocument())
    })

    it('is failed when the catalog is not the shape expected', async () => {
      const { core, coreHttp } = renderWithStore(<Probe />, {}, { coreState: { status: 'starting' } })
      coreHttp.answer('/api/catalog', {})
      core.emitState(ready)

      expect(await screen.findByText('failed')).toBeInTheDocument()
    })

    it('keeps an older answer and is not failed when a refresh fails', async () => {
      const { coreHttp } = renderWithStore(<Probe />, {}, { setup: { catalog: { ...good, entries: [] } } })
      await vi.waitFor(() => expect(catalogRequests(coreHttp.requests)).toBe(1))
      coreHttp.answer('/api/catalog', good)
      act(() => screen.getByRole('button', { name: 'Refresh' }).click())
      expect(await screen.findByText('qwen3-4b 1024')).toBeInTheDocument()

      coreHttp.answer('/api/catalog', down.body, { status: down.status })
      act(() => screen.getByRole('button', { name: 'Refresh' }).click())
      await vi.waitFor(() => expect(catalogRequests(coreHttp.requests)).toBe(3))

      expect(screen.getByText('qwen3-4b 1024')).toBeInTheDocument()
      expect(screen.getByText('not failed')).toBeInTheDocument()
    })
  })
})
