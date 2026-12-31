import { act, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Shell } from '@app/shell/Shell'
import { settingsOpened } from '@app/store/uiSlice'
import type { FakeCoreHttp } from '../../fakeCoreHttp'
import { renderWithStore } from '../../renderWithStore'
import { nomic, openModels, qwen, ready, rowName } from '../features/models/openModelsSection'

const focus = (): void => {
  act(() => void window.dispatchEvent(new Event('focus')))
}

const listRequests = (http: FakeCoreHttp): number =>
  http.requests.filter((request) => new URL(request.url).pathname === '/api/models').length

const welcome = "Let's get you a model"

describe('followModelsFolder', () => {
  it('shows a model added to the folder once the window gets the focus', async () => {
    const { coreHttp } = await openModels({}, { coreState: ready, models: [qwen] })
    await screen.findByRole('button', { name: rowName(qwen) })
    await waitFor(() => expect(coreHttp.openStreams()).toBe(1))
    // No event goes with it, as for a file copied by hand.
    coreHttp.answer('/api/models', { models: [qwen, nomic] })
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(screen.queryByRole('button', { name: rowName(nomic) })).not.toBeInTheDocument()

    focus()

    expect(await screen.findByRole('button', { name: rowName(nomic) })).toBeInTheDocument()
  })

  it('leaves the welcome page once a focus brings a chat model', async () => {
    const { coreHttp } = renderWithStore(<Shell />, {}, { coreState: ready, models: [] })
    expect(await screen.findByRole('heading', { name: welcome })).toBeInTheDocument()
    await waitFor(() => expect(coreHttp.openStreams()).toBe(1))
    coreHttp.answer('/api/models', { models: [qwen] })

    focus()

    await waitFor(() => expect(screen.queryByRole('heading', { name: welcome })).not.toBeInTheDocument())
  })

  it('asks core for no list without a connection', async () => {
    const { store, coreHttp } = renderWithStore(<Shell />, {}, { coreState: { status: 'starting' } })
    act(() => {
      store.dispatch(settingsOpened({ section: 'models' }))
    })
    await screen.findByRole('region', { name: 'Models' })

    focus()
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))

    expect(listRequests(coreHttp)).toBe(0)
  })
})
