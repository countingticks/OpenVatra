import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { updateSearchSettings } from '@app/core/searchSettings'
import { WebSearchSettings } from '@app/features/settings/WebSearchSettings'
import { coreWrites } from '../../../fakeCoreHttp'
import { exampleConnection, renderWithStore } from '../../../renderWithStore'

const ready = { status: 'ready', port: 53121, version: '1', connection: exampleConnection } as const
const path = '/api/config/search'

type Value = {
  provider: 'duckduckgo' | 'brave' | 'google' | 'tavily' | 'searxng'
  searxngUrl: string | null
}

function show(
  value: Value = { provider: 'duckduckgo', searxngUrl: null }
): ReturnType<typeof renderWithStore> {
  const rendered = renderWithStore(<WebSearchSettings />, {}, { coreState: ready })
  rendered.coreHttp.setConfig('search', { rev: 4, value })
  return rendered
}

const puts = (http: ReturnType<typeof renderWithStore>['coreHttp']): unknown[] =>
  coreWrites(http)
    .filter((write) => write.method === 'PUT' && write.path === path)
    .map((write) => write.body)

const picker = (): Promise<HTMLElement> => screen.findByRole('combobox', { name: 'Provider' })

async function choose(name: string): Promise<void> {
  fireEvent.click(await picker())
  // Base UI's Select picks on the whole pointer sequence, not on click alone.
  const option = await screen.findByRole('option', { name })
  fireEvent.pointerDown(option)
  fireEvent.mouseDown(option)
  fireEvent.pointerUp(option)
  fireEvent.mouseUp(option)
  fireEvent.click(option)
}
const address = (): HTMLElement => screen.getByRole('textbox', { name: 'SearXNG address' })

describe('WebSearchSettings', () => {
  it('shows the saved provider, and no address field with DuckDuckGo', async () => {
    show()

    expect(await screen.findByRole('heading', { name: 'Web search' })).toBeInTheDocument()
    await waitFor(async () => expect(await picker()).toHaveTextContent('DuckDuckGo'))
    expect(screen.queryByRole('textbox', { name: 'SearXNG address' })).not.toBeInTheDocument()
  })

  it('lists every provider, Google with its service', async () => {
    show()

    fireEvent.click(await picker())

    await screen.findAllByRole('option')
    const names = ['DuckDuckGo', 'Brave Search', 'Google', 'Tavily', 'SearXNG']
    expect(screen.getAllByRole('option')).toHaveLength(names.length)
    for (const name of names) {
      const option = screen.getByRole('option', { name })
      if (name === 'Google') expect(option).toHaveAccessibleDescription('Serper')
      else expect(option).not.toHaveAccessibleDescription()
    }
  })

  it('saves Brave at once with the last rev', async () => {
    const { coreHttp } = show()

    await choose('Brave Search')

    await waitFor(() =>
      expect(puts(coreHttp)).toEqual([{ rev: 4, value: { provider: 'brave', searxngUrl: null } }])
    )
    await waitFor(async () => expect(await picker()).toHaveTextContent('Brave Search'))
  })

  it('needs no key and offers Test with DuckDuckGo', async () => {
    show({ provider: 'duckduckgo', searxngUrl: null })

    expect(await screen.findByRole('button', { name: 'Test' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
  })

  it('writes nothing for SearXNG with no address and says what is missing', async () => {
    const { coreHttp } = show()

    await choose('SearXNG')

    expect(await screen.findByText('Enter your SearXNG address to turn it on.')).toBeInTheDocument()
    expect(await picker()).toHaveTextContent('SearXNG')
    expect(puts(coreHttp)).toEqual([])
  })

  it('saves provider and address in one PUT when a valid address is left', async () => {
    const { coreHttp } = show()
    await choose('SearXNG')

    fireEvent.change(await screen.findByRole('textbox', { name: 'SearXNG address' }), {
      target: { value: ' http://localhost:8888 ' }
    })
    fireEvent.blur(address())

    await waitFor(() =>
      expect(puts(coreHttp)).toEqual([
        { rev: 4, value: { provider: 'searxng', searxngUrl: 'http://localhost:8888' } }
      ])
    )
  })

  it.each(['ftp://x', 'not a url'])('shows an alert and writes nothing for %s', async (text) => {
    const { coreHttp } = show()
    await choose('SearXNG')

    fireEvent.change(await screen.findByRole('textbox', { name: 'SearXNG address' }), {
      target: { value: text }
    })
    fireEvent.blur(address())

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Enter an http:// or https:// address.')
    expect(screen.queryByText('Enter your SearXNG address to turn it on.')).toBeNull()
    expect(address()).toHaveAccessibleDescription(alert.textContent ?? '')
    expect(puts(coreHttp)).toEqual([])
  })

  it('saves SearXNG at once when an address is saved, and shows it', async () => {
    const { coreHttp } = show({ provider: 'duckduckgo', searxngUrl: 'http://localhost:8888' })

    await choose('SearXNG')

    await waitFor(() =>
      expect(puts(coreHttp)).toEqual([
        { rev: 4, value: { provider: 'searxng', searxngUrl: 'http://localhost:8888' } }
      ])
    )
    expect(await screen.findByRole('textbox', { name: 'SearXNG address' })).toHaveValue(
      'http://localhost:8888'
    )
  })

  it("shows a message when the write fails and goes back to core's provider", async () => {
    const { coreHttp } = show()
    coreHttp.respond('PUT', path, () => ({ status: 500, body: { error: 'internal', message: 'boom' } }))

    await choose('Brave Search')

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save. Try again.")
    expect(await picker()).toHaveTextContent('DuckDuckGo')
  })

  it('folds the key field away when the provider goes from Brave Search to DuckDuckGo', async () => {
    show({ provider: 'brave', searxngUrl: null })
    expect(await screen.findByLabelText('Brave Search key')).toBeInTheDocument()

    await choose('DuckDuckGo')

    await waitFor(() => expect(screen.queryByLabelText('Brave Search key')).not.toBeInTheDocument())
  })

  describe('Brave key and test', () => {
    const brave: Value = { provider: 'brave', searxngUrl: null }
    const keyBox = (): Promise<HTMLElement> => screen.findByLabelText('Brave Search key')
    const keyWrites = (http: ReturnType<typeof renderWithStore>['coreHttp']): unknown[] =>
      coreWrites(http).filter((write) => write.path.startsWith('/api/search/keys/'))

    it('saves a key once something is typed and then shows Key saved', async () => {
      const { coreHttp } = show(brave)
      const box = await keyBox()
      const save = screen.getByRole('button', { name: 'Save' })
      expect(save).toBeDisabled()

      fireEvent.change(box, { target: { value: 'BSA-secret' } })
      fireEvent.click(save)

      expect(await screen.findByText('Key saved')).toBeInTheDocument()
      expect(keyWrites(coreHttp)).toEqual([
        { method: 'PUT', path: '/api/search/keys/brave', body: { key: 'BSA-secret' } }
      ])
      expect(screen.queryByLabelText('Brave Search key')).not.toBeInTheDocument()
    })

    it("shows core's message for a refused key and keeps what was typed", async () => {
      const { coreHttp } = show(brave)
      coreHttp.respond('PUT', '/api/search/keys/brave', () => ({
        status: 400,
        body: { error: 'invalid_key', message: 'The key must be 1 to 200 printable characters.' }
      }))
      const box = await keyBox()

      fireEvent.change(box, { target: { value: 'bad key' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'The key must be 1 to 200 printable characters.'
      )
      expect(box).toHaveValue('bad key')
    })

    it('shows the input on Replace and goes back to Key saved on Cancel without a request', async () => {
      const { coreHttp } = show(brave)
      coreHttp.searchKeySet = true

      fireEvent.click(await screen.findByRole('button', { name: 'Replace' }))
      expect(await keyBox()).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(await screen.findByText('Key saved')).toBeInTheDocument()
      expect(keyWrites(coreHttp)).toEqual([])
    })

    it('removes the key and shows the input again', async () => {
      const { coreHttp } = show(brave)
      coreHttp.searchKeySet = true

      fireEvent.click(await screen.findByRole('button', { name: 'Remove' }))

      expect(await keyBox()).toBeInTheDocument()
      expect(keyWrites(coreHttp)).toEqual([
        { method: 'DELETE', path: '/api/search/keys/brave', body: undefined }
      ])
    })

    it('shows the answer of Test, as an error when it is not ok', async () => {
      const { coreHttp } = show(brave)

      fireEvent.click(await screen.findByRole('button', { name: 'Test' }))
      const status = await screen.findByRole('status')
      expect(status).toHaveTextContent('Search works.')
      expect(status).not.toHaveClass('text-destructive')

      coreHttp.respond('POST', '/api/search/test', () => ({
        body: { ok: false, message: 'Brave refused the key.' }
      }))
      fireEvent.click(screen.getByRole('button', { name: 'Test' }))

      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Brave refused the key.'))
      expect(screen.getByRole('status')).toHaveClass('text-destructive')
    })

    it('drops the answer of Test once a proxy is saved', async () => {
      const { coreHttp } = show(brave)
      fireEvent.click(await screen.findByRole('button', { name: 'Test' }))
      expect(await screen.findByRole('status')).toHaveTextContent('Search works.')

      const proxy = screen.getByRole('textbox', { name: 'Web search proxy' })
      fireEvent.change(proxy, { target: { value: 'localhost:8080' } })
      fireEvent.blur(proxy)

      await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
      expect(puts(coreHttp)).toHaveLength(1)
    })

    it.each([
      ['google', 'Serper key'],
      ['tavily', 'Tavily key']
    ] as const)('saves the %s key under its own provider', async (provider, label) => {
      const { coreHttp } = show({ provider, searxngUrl: null })

      fireEvent.change(await screen.findByLabelText(label), { target: { value: 'k-1' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))

      expect(await screen.findByText('Key saved')).toBeInTheDocument()
      expect(keyWrites(coreHttp)).toEqual([
        { method: 'PUT', path: `/api/search/keys/${provider}`, body: { key: 'k-1' } }
      ])
    })

    it('drops a half-typed key when the provider changes', async () => {
      show(brave)
      fireEvent.change(await keyBox(), { target: { value: 'typed-for-brave' } })

      await choose('Tavily')

      expect(await screen.findByLabelText('Tavily key')).toHaveValue('')
    })
  })

  describe('Test against what is on screen', () => {
    const testButton = (): Promise<HTMLElement> => screen.findByRole('button', { name: 'Test' })
    const proxy = (): HTMLElement => screen.getByRole('textbox', { name: 'Web search proxy' })
    const type = (field: HTMLElement, value: string): void =>
      void fireEvent.change(field, { target: { value } })
    const sent = (http: ReturnType<typeof renderWithStore>['coreHttp']): string[] =>
      coreWrites(http).map((write) => `${write.method} ${write.path}`)
    const tests = (http: ReturnType<typeof renderWithStore>['coreHttp']): number =>
      sent(http).filter((write) => write === 'POST /api/search/test').length

    /** As the mouse does it: the field is left, and the same button, still enabled, is clicked. */
    async function leaveForTest(field: HTMLElement): Promise<void> {
      const button = await testButton()
      fireEvent.blur(field)
      expect(screen.getByRole('button', { name: 'Test' })).toBe(button)
      expect(button).toBeEnabled()
      fireEvent.click(button)
    }

    it('is disabled while the SearXNG address is not one', async () => {
      show()
      await choose('SearXNG')
      const button = await testButton()
      expect(button).toBeDisabled()

      type(address(), 'http://localhost:8888')
      expect(button).toBeEnabled()

      type(address(), 'ftp://x')
      expect(button).toBeDisabled()
    })

    it('counts the first click after an address is typed, and keeps the answer', async () => {
      const { coreHttp } = show()
      await choose('SearXNG')
      type(address(), 'http://localhost:8888')

      await leaveForTest(address())

      // Nothing has answered yet.
      expect(address()).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Testing…' })).toBeDisabled()
      expect(await screen.findByRole('status')).toHaveTextContent('Search works.')
      await waitFor(() => expect(screen.queryByText('Enter your SearXNG address to turn it on.')).toBeNull())
      expect(screen.getByRole('status')).toHaveTextContent('Search works.')
      expect(sent(coreHttp)).toEqual([`PUT ${path}`, 'POST /api/search/test'])
    })

    it('keeps an address typed while the one before is saved', async () => {
      const { store } = show({ provider: 'searxng', searxngUrl: 'http://localhost:8888' })
      await testButton()
      type(address(), 'http://localhost:1111')
      fireEvent.keyDown(address(), { key: 'Enter' })
      type(address(), 'http://localhost:2222')

      await act(() => store.dispatch(updateSearchSettings({})))

      expect(address()).toHaveValue('http://localhost:2222')
    })

    it('counts the first click after a proxy is typed, and keeps the answer', async () => {
      const { coreHttp } = show()
      await testButton()
      type(proxy(), 'localhost:8080')

      await leaveForTest(proxy())

      expect(await screen.findByRole('status')).toHaveTextContent('Search works.')
      expect(proxy()).toHaveValue('http://localhost:8080')
      expect(screen.getByRole('status')).toHaveTextContent('Search works.')
      expect(sent(coreHttp)).toEqual([`PUT ${path}`, 'POST /api/search/test'])
    })

    it('runs no test and shows no earlier answer when the save fails', async () => {
      const { coreHttp } = show()
      fireEvent.click(await testButton())
      expect(await screen.findByRole('status')).toHaveTextContent('Search works.')
      coreHttp.respond('PUT', path, () => ({ status: 500, body: { error: 'internal', message: 'boom' } }))
      await choose('SearXNG')
      type(address(), 'http://localhost:8888')

      await leaveForTest(address())

      expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save. Try again.")
      expect(await testButton()).toBeEnabled()
      expect(screen.queryByRole('status')).toBeNull()
      expect(tests(coreHttp)).toBe(1)
    })

    it('sends no test once Settings closed while it waited', async () => {
      const { coreHttp, store, unmount } = show()
      await testButton()
      type(proxy(), 'localhost:8080')
      await leaveForTest(proxy())

      unmount()

      // Queued behind the proxy's save, so the test would have gone by now.
      await act(() => store.dispatch(updateSearchSettings({})))
      expect(tests(coreHttp)).toBe(0)
    })

    it('is disabled while a typed key is not saved', async () => {
      show({ provider: 'brave', searxngUrl: null })
      const box = await screen.findByLabelText('Brave Search key')
      const button = await testButton()

      type(box, 'BSA-secret')
      expect(button).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(await screen.findByText('Key saved')).toBeInTheDocument()
      expect(button).toBeEnabled()

      fireEvent.click(screen.getByRole('button', { name: 'Replace' }))
      type(screen.getByLabelText('Brave Search key'), 'BSA-other')
      expect(button).toBeDisabled()
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(button).toBeEnabled()
    })

    it('is disabled while the proxy is not one', async () => {
      show()
      const button = await testButton()

      type(proxy(), 'localhost')
      expect(button).toBeDisabled()

      type(proxy(), '')
      expect(button).toBeEnabled()
    })
  })
})
