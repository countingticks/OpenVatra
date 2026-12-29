import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Shell } from '@app/shell/Shell'
import type { DownloadItem, ModelInfo } from '@app/core/types'
import type { Hint } from '@app/ui/Hint'
import { renderWithStore } from '../../../renderWithStore'

/** With a chat model the chat, with its title row, is shown. */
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

/** The labels of the hints rendered since the last reset: nearly every control of the window has one. */
const rendered: string[] = []

vi.mock('@app/ui/Hint', async (original) => {
  const actual = await original<{ Hint: typeof Hint }>()
  return {
    ...actual,
    Hint: (props: React.ComponentProps<typeof Hint>) => {
      rendered.push(String(props.label))
      return <actual.Hint {...props} />
    }
  }
})

const ring = (): HTMLElement | null => screen.queryByRole('button', { name: /^Downloads,/ })

async function show(items: DownloadItem[]): Promise<ReturnType<typeof renderWithStore>> {
  const shown = renderWithStore(<Shell />, {}, { models: [tiny], setup: { downloads: items } })
  await screen.findByText(/^(No chats yet|Chats couldn.t be loaded)$/)
  await act(async () => {})
  return shown
}

describe('the download ring', () => {
  it('counts the running ones and says the share of all of them, without the paused one', async () => {
    const { setup } = await show([item('a')])
    // Pushed later: a paused download in the first queue opens the resume dialog.
    setup.emitDownloads([
      item('a', { bytes: 300 }),
      item('b', { state: 'queued' }),
      item('c', { state: 'paused', bytes: 900 })
    ])

    const button = await screen.findByRole('button', { name: 'Downloads, 2 running' })
    expect(button).toHaveAccessibleDescription('15%')
    expect(within(button).getByText('2')).toBeInTheDocument()

    setup.emitDownloads([item('a', { bytes: 300 })])

    const one = await screen.findByRole('button', { name: 'Downloads, 1 running' })
    expect(within(one).queryByText('1')).not.toBeInTheDocument()
  })

  it.each(['paused', 'error', 'done'] as const)('is not there with only a %s download', async (state) => {
    const { setup, store } = await show([item('a')])
    expect(ring()).toBeInTheDocument()

    setup.emitDownloads([item('a', { state })])

    await waitFor(() => expect(ring()).not.toBeInTheDocument())
    expect(store.getState().coreConnection).not.toBeNull()
  })

  it('is not there while core is not ready', async () => {
    const { core } = await show([item('a')])
    expect(ring()).toBeInTheDocument()

    core.emitState({ status: 'starting' })

    expect(ring()).not.toBeInTheDocument()
  })

  it('opens Settings on Models', async () => {
    await show([item('a')])

    fireEvent.click(screen.getByRole('button', { name: 'Downloads, 1 running' }))

    const dialog = await screen.findByRole('dialog', { name: 'Settings' })
    expect(within(dialog).getByRole('heading', { name: 'Models' })).toBeInTheDocument()
  })

  it('makes room on the title row, only with the sidebar closed', async () => {
    const { setup } = await show([item('a')])
    const row = (): Element => document.querySelector('[data-sidebar]')!
    expect(row()).not.toHaveAttribute('data-beside-ring')

    fireEvent.click(screen.getByRole('button', { name: 'Sidebar' }))
    expect(row()).toHaveAttribute('data-beside-ring')

    setup.emitDownloads([])
    await waitFor(() => expect(row()).not.toHaveAttribute('data-beside-ring'))
  })

  it('a progress event renders the ring, and neither the shell nor the chat', async () => {
    const { setup } = await show([item('a')])
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
    rendered.length = 0

    setup.emitDownloads([item('a', { bytes: 500 })])
    await waitFor(() => expect(ring()).toHaveAccessibleDescription('50%'))

    expect(new Set(rendered)).toEqual(new Set(['Downloads']))
  })
})
