import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { updateSearchSettings } from '@app/core/searchSettings'
import { SettingsDialog } from '@app/features/settings'
import { settingsOpened } from '@app/store/uiSlice'
import { MessageRegion } from '@app/ui/MessageRegion'
import { coreWrites } from '../../../fakeCoreHttp'
import { exampleConnection, renderWithStore } from '../../../renderWithStore'

const ready = { status: 'ready', port: 53121, version: '1', connection: exampleConnection } as const
const path = '/api/config/search'

type Rendered = ReturnType<typeof renderWithStore>

const base = { provider: 'duckduckgo', searxngUrl: null as string | null }

async function show(value: object = base): Promise<Rendered> {
  const rendered = renderWithStore(
    <>
      <SettingsDialog />
      <MessageRegion expanded={false} />
    </>,
    {},
    { coreState: ready }
  )
  rendered.coreHttp.setConfig('search', { rev: 4, value })
  act(() => {
    rendered.store.dispatch(settingsOpened({ section: 'chat' }))
  })
  await screen.findByRole('textbox', { name: 'Web search proxy' })
  return rendered
}

const puts = (rendered: Rendered): unknown[] =>
  coreWrites(rendered.coreHttp)
    .filter((write) => write.method === 'PUT' && write.path === path)
    .map((write) => (write.body as { value: unknown }).value)

const type = (field: HTMLElement, value: string): void => void fireEvent.change(field, { target: { value } })
const escape = (field: HTMLElement): void => void fireEvent.keyDown(field, { key: 'Escape' })
const closed = (): Promise<void> => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

const expectAlert = async (text: string): Promise<void> => {
  expect(await screen.findByRole('alert')).toHaveTextContent(text)
  // The whole sentence, not a longer one that starts with it.
  expect(screen.getByText(text)).toBeInTheDocument()
}

const fields = [
  {
    name: 'Blocked sites',
    saved: base,
    typed: 'example.com',
    put: { ...base, blockedDomains: ['example.com'] },
    bad: 'printer',
    refused: 'Blocked sites weren\'t saved. "printer" isn\'t a site. Enter one like example.com.',
    failed: "Blocked sites weren't saved."
  },
  {
    name: 'Web search proxy',
    saved: base,
    typed: 'http://localhost:8080',
    put: { ...base, proxy: 'http://localhost:8080' },
    bad: 'localhost',
    refused: "The web search proxy wasn't saved. Enter an address like http://localhost:8080.",
    failed: "The web search proxy wasn't saved."
  },
  {
    name: 'SearXNG address',
    saved: { provider: 'searxng', searxngUrl: 'http://localhost:8888' },
    typed: 'http://localhost:9999',
    put: { provider: 'searxng', searxngUrl: 'http://localhost:9999' },
    bad: 'ftp://x',
    refused: "The SearXNG address wasn't saved. Enter an http:// or https:// address.",
    failed: "The SearXNG address wasn't saved."
  }
]

describe.each(fields)('$name when Settings closes on it', (row) => {
  const box = (): HTMLElement => screen.getByRole('textbox', { name: row.name })

  async function typed(text: string): Promise<Rendered> {
    const rendered = await show(row.saved)
    fireEvent.focus(box())
    type(box(), text)
    return rendered
  }

  it('saves what was typed, once, without a message', async () => {
    const rendered = await typed(row.typed)

    escape(box())

    await closed()
    await waitFor(() => expect(puts(rendered)).toEqual([row.put]))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('saves nothing more after the field was left', async () => {
    const rendered = await typed(row.typed)

    fireEvent.blur(box())
    escape(box())

    await closed()
    // Writes are queued: a second one of the field's would be before this one.
    await act(() => rendered.store.dispatch(updateSearchSettings({})))
    expect(puts(rendered)).toEqual([row.put, row.put])
  })

  it('says why a text that cannot be used was not saved', async () => {
    const rendered = await typed(row.bad)

    escape(box())

    await closed()
    await expectAlert(row.refused)
    expect(puts(rendered)).toEqual([])
  })

  it('says when the save fails', async () => {
    const rendered = await typed(row.typed)
    rendered.coreHttp.respond('PUT', path, () => ({
      status: 500,
      body: { error: 'internal', message: 'boom' }
    }))

    escape(box())

    await closed()
    await expectAlert(row.failed)
  })
})

describe('a search key when Settings closes on it', () => {
  it('is never sent', async () => {
    const rendered = await show({ provider: 'brave', searxngUrl: null })
    const key = await screen.findByLabelText('Brave Search key')
    type(key, 'BSA-secret')

    escape(key)

    await closed()
    expect(
      coreWrites(rendered.coreHttp).filter((write) => write.path.startsWith('/api/search/keys/'))
    ).toEqual([])
  })
})
