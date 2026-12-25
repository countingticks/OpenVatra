import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { WebSearchSettings } from '@app/features/settings/WebSearchSettings'
import { coreWrites } from '../../../fakeCoreHttp'
import { exampleConnection, renderWithStore } from '../../../renderWithStore'

const ready = { status: 'ready', port: 53121, version: '1', connection: exampleConnection } as const
const path = '/api/config/search'

type Shown = ReturnType<typeof renderWithStore>

async function show(proxy?: string): Promise<{ http: Shown['coreHttp']; field: HTMLElement }> {
  const { coreHttp } = renderWithStore(<WebSearchSettings />, {}, { coreState: ready })
  coreHttp.setConfig('search', { rev: 4, value: { provider: 'duckduckgo', searxngUrl: null, proxy } })
  return { http: coreHttp, field: await screen.findByRole('textbox', { name: 'Web search proxy' }) }
}

const puts = (http: Shown['coreHttp']): unknown[] =>
  coreWrites(http)
    .filter((write) => write.method === 'PUT' && write.path === path)
    .map((write) => write.body)

const saved = (proxy: string | null, rev = 4): unknown => ({
  rev,
  value: { provider: 'duckduckgo', searxngUrl: null, proxy }
})

const type = (field: HTMLElement, value: string): void => void fireEvent.change(field, { target: { value } })

describe('ProxyRow', () => {
  it('shows the saved proxy', async () => {
    const { field } = await show('http://localhost:8080')

    expect(field).toHaveValue('http://localhost:8080')
  })

  it('saves once on Enter, and leaving the field after it saves nothing more', async () => {
    const { http, field } = await show()

    type(field, 'http://localhost:8080')
    fireEvent.keyDown(field, { key: 'Enter' })
    fireEvent.blur(field)
    await waitFor(() => expect(puts(http)).toEqual([saved('http://localhost:8080')]))

    // Writes are queued: a second one of the same address would be before this one.
    type(field, 'http://localhost:9090')
    fireEvent.blur(field)
    await waitFor(() => expect(puts(http)).toHaveLength(2))
    expect(puts(http)[1]).toEqual(saved('http://localhost:9090', 5))
  })

  it.each([
    ['localhost:8080', 'http://localhost:8080'],
    ['http://proxy:80/', 'http://proxy:80']
  ])('saves %s as %s', async (text, proxy) => {
    const { http, field } = await show()

    type(field, text)
    fireEvent.blur(field)

    await waitFor(() => expect(field).toHaveValue(proxy))
    expect(puts(http)).toEqual([saved(proxy)])
  })

  it.each([
    'https://localhost:8080',
    'socks5://localhost:1080',
    'http://localhost',
    'localhost',
    'http://user@localhost:8080',
    'http://localhost:8080/path',
    'http://localhost:70000'
  ])('refuses %s and writes nothing', async (text) => {
    const { http, field } = await show()

    type(field, text)
    fireEvent.blur(field)

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Enter an address like http://localhost:8080.')
    expect(field).toHaveAccessibleDescription(alert.textContent ?? '')
    expect(field).toHaveValue(text)
    expect(puts(http)).toEqual([])
  })

  it('saves no proxy when the field is emptied', async () => {
    const { http, field } = await show('http://localhost:8080')

    type(field, '')
    fireEvent.blur(field)

    await waitFor(() => expect(puts(http)).toEqual([saved(null)]))
  })

  it("shows a message when the write fails and goes back to core's proxy", async () => {
    const { http, field } = await show('http://localhost:8080')
    http.respond('PUT', path, () => ({ status: 500, body: { error: 'internal', message: 'boom' } }))

    type(field, 'localhost:9090')
    fireEvent.blur(field)

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save. Try again.")
    expect(field).toHaveValue('http://localhost:8080')
  })
})
