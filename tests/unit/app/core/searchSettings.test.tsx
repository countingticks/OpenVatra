import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useGetConfigSearchQuery, useGetSearchQuery } from '@app/core/generated'
import { searchSettingsSettled, updateSearchSettings } from '@app/core/searchSettings'
import { useAppDispatch } from '@app/store/hooks'
import { coreWrites } from '../../fakeCoreHttp'
import { exampleConnection, renderWithStore } from '../../renderWithStore'

const ready = { status: 'ready', port: 53121, version: '1', connection: exampleConnection } as const

function Probe(): React.JSX.Element {
  const dispatch = useAppDispatch()
  useGetConfigSearchQuery()
  const { data } = useGetSearchQuery()
  return (
    <button type="button" onClick={() => void dispatch(updateSearchSettings({ provider: 'brave' }))}>
      Save {data?.provider ?? 'unknown'}
    </button>
  )
}

const searchReads = (http: ReturnType<typeof renderWithStore>['coreHttp']): number =>
  http.requests.filter((r) => r.method === 'GET' && new URL(r.url).pathname === '/api/search').length

describe('updateSearchSettings', () => {
  it('PUTs the last rev with the cached value merged with the change', async () => {
    const { coreHttp } = renderWithStore(<Probe />, {}, { coreState: ready })

    fireEvent.click(await screen.findByRole('button', { name: 'Save duckduckgo' }))

    await waitFor(() =>
      expect(coreWrites(coreHttp)).toEqual([
        {
          method: 'PUT',
          path: '/api/config/search',
          body: { rev: 1, value: { provider: 'brave', searxngUrl: null } }
        }
      ])
    )
  })

  it('asks GET /api/search again after the write', async () => {
    const { coreHttp } = renderWithStore(<Probe />, {}, { coreState: ready })

    fireEvent.click(await screen.findByRole('button', { name: 'Save duckduckgo' }))

    expect(await screen.findByRole('button', { name: 'Save brave' })).toBeInTheDocument()
    expect(searchReads(coreHttp)).toBe(2)
  })
})

describe('searchSettingsSettled', () => {
  /** Rendered and connected: a write sent before core answers fails by itself. */
  async function start(): Promise<ReturnType<typeof renderWithStore>> {
    const rendered = renderWithStore(<Probe />, {}, { coreState: ready })
    await screen.findByRole('button', { name: 'Save duckduckgo' })
    return rendered
  }

  /** The first PUT fails, the later ones are saved. */
  function failOnce(coreHttp: ReturnType<typeof renderWithStore>['coreHttp']): void {
    let failed = false
    coreHttp.respond('PUT', '/api/config/search', () => {
      if (failed) return { body: { rev: 2, value: { provider: 'brave', searxngUrl: null } } }
      failed = true
      return { status: 500, body: { error: 'internal', message: 'boom' } }
    })
  }

  it('is true with nothing written', async () => {
    const { store } = await start()

    await expect(store.dispatch(searchSettingsSettled())).resolves.toBe(true)
  })

  it('is false when the pending write fails, and true again once nothing is pending', async () => {
    const { store, coreHttp } = await start()
    failOnce(coreHttp)

    const write = store.dispatch(updateSearchSettings({ provider: 'brave' }))
    const settled = store.dispatch(searchSettingsSettled())

    await expect(write).rejects.toMatchObject({ status: 500 })
    await expect(settled).resolves.toBe(false)
    await expect(store.dispatch(searchSettingsSettled())).resolves.toBe(true)
  })

  it('is false when the first of two writes fails', async () => {
    const { store, coreHttp } = await start()
    failOnce(coreHttp)

    const first = store.dispatch(updateSearchSettings({ provider: 'brave' }))
    const second = store.dispatch(updateSearchSettings({ provider: 'brave' }))
    const settled = store.dispatch(searchSettingsSettled())

    await expect(first).rejects.toMatchObject({ status: 500 })
    await expect(second).resolves.toBeUndefined()
    await expect(settled).resolves.toBe(false)
  })
})
