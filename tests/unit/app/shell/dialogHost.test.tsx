// A dialog that fails to render closes alone. Each is made to fail through one component it draws, behind a switch.
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as GeneralModule from '@app/features/settings/GeneralSection'
import type * as BarModule from '@app/features/models/DownloadBar'
import type * as ComboboxModule from '@app/ui/combobox'
import type { DownloadItem, ModelInfo } from '@app/core/types'
import { Shell } from '@app/shell/Shell'
import { selectSettingsOpen } from '@app/store/uiSlice'
import { coreWrites } from '../../fakeCoreHttp'
import { exampleConnection, renderWithStore } from '../../renderWithStore'

const chatModel: ModelInfo = {
  id: 'Qwen3-8B',
  state: 'stopped',
  busy: false,
  sizeBytes: 1024,
  kind: 'chat',
  context: null,
  maxContext: null,
  moe: false,
  name: 'Qwen3-8B',
  quant: null,
  tags: [],
  memory: null
}

const broken = vi.hoisted(() => ({ settings: false, palette: false, resume: false }))

vi.mock('@app/features/settings/GeneralSection', async (importActual) => {
  const actual = await importActual<typeof GeneralModule>()
  return {
    GeneralSection: () => {
      if (broken.settings) throw new Error('general broke')
      return <actual.GeneralSection />
    }
  }
})

vi.mock('@app/ui/combobox', async (importActual) => {
  const actual = await importActual<typeof ComboboxModule>()
  return {
    ...actual,
    ComboboxInput: (props: React.ComponentProps<typeof actual.ComboboxInput>) => {
      if (broken.palette) throw new Error('palette broke')
      return <actual.ComboboxInput {...props} />
    }
  }
})

vi.mock('@app/features/models/DownloadBar', async (importActual) => {
  const actual = await importActual<typeof BarModule>()
  return {
    DownloadBar: (props: React.ComponentProps<typeof actual.DownloadBar>) => {
      if (broken.resume) throw new Error('bar broke')
      return <actual.DownloadBar {...props} />
    }
  }
})

beforeEach(() => {
  Object.assign(broken, { settings: false, palette: false, resume: false })
  // React reports caught render errors to the console; keep the test output readable.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

const pressCtrl = (key: string): void => {
  fireEvent.keyDown(window, { key, ctrlKey: true })
}

const settingsDialog = (): HTMLElement | null => screen.queryByRole('dialog', { name: 'Settings' })

describe('a dialog that fails', () => {
  it('closes Settings with a message and leaves the rest usable', async () => {
    broken.settings = true
    // With a chat model the message box is on screen, not the welcome page.
    const { store } = renderWithStore(<Shell />, {}, { models: [chatModel] })

    pressCtrl(',')

    expect(await screen.findByRole('alert')).toHaveTextContent("Settings couldn't be shown")
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(selectSettingsOpen(store.getState())).toBe(false)
    const box = await screen.findByPlaceholderText('Ask anything…')
    fireEvent.change(box, { target: { value: 'still here' } })
    expect(box).toHaveValue('still here')

    pressCtrl('k')

    expect(await screen.findByRole('dialog', { name: 'Command palette' })).toBeInTheDocument()
  })

  it('opens Settings on General again once it works', async () => {
    broken.settings = true
    renderWithStore(<Shell />)
    pressCtrl(',')
    await screen.findByRole('alert')

    broken.settings = false
    pressCtrl(',')

    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'General' })).toBeInTheDocument()
  })

  it('says it once when Settings fails twice, and leaves it closed', async () => {
    broken.settings = true
    const { store } = renderWithStore(<Shell />)
    pressCtrl(',')
    await screen.findByRole('alert')

    pressCtrl(',')
    await act(async () => {})

    // It did fail both times.
    const failures = vi
      .mocked(console.error)
      .mock.calls.filter(([text]) => text === 'A page failed to render')
    expect(failures).toHaveLength(2)
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(selectSettingsOpen(store.getState())).toBe(false)
    expect(settingsDialog()).not.toBeInTheDocument()
  })

  it('closes the palette with a message, and Settings still opens', async () => {
    broken.palette = true
    renderWithStore(<Shell />)

    pressCtrl('k')

    expect(await screen.findByRole('alert')).toHaveTextContent("Search couldn't be shown")
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    pressCtrl(',')

    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
  })

  it('drops the resume offer with a message, without touching the download', async () => {
    broken.resume = true
    const paused: DownloadItem = {
      id: 'qwen3-8b',
      name: 'qwen3-8b.gguf',
      state: 'paused',
      bytes: 1024,
      total: 2048,
      speed: 0
    }
    const { coreHttp } = renderWithStore(
      <Shell />,
      {},
      {
        coreState: { status: 'ready', port: 1234, version: '1', connection: exampleConnection },
        // With a chat model the welcome page, which draws a bar of its own, isn't shown.
        models: [chatModel],
        setup: { downloads: [paused] }
      }
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Unfinished downloads couldn't be shown. They are in Settings › Models."
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(coreWrites(coreHttp).filter((write) => write.path.startsWith('/api/downloads'))).toEqual([])

    pressCtrl(',')

    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
  })
})
