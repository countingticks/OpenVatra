import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LocalApiSettings } from '@app/features/settings/LocalApiSettings'
import { coreWrites } from '../../../fakeCoreHttp'
import type { OptionalMember } from '../../../fakePlatform'
import { exampleConnection, renderWithStore } from '../../../renderWithStore'

const ready = { status: 'ready', port: 53121, version: '1', connection: exampleConnection } as const
const path = '/api/config/api'
const key = 'ov-' + 'a'.repeat(64)

type Http = ReturnType<typeof renderWithStore>['coreHttp']

interface Options {
  enabled?: boolean
  listening?: boolean
  error?: string
  omit?: readonly OptionalMember[]
}

function show({ enabled = false, listening = false, error, omit }: Options = {}): ReturnType<
  typeof renderWithStore
> {
  const rendered = renderWithStore(<LocalApiSettings />, {}, { coreState: ready, omit })
  rendered.coreHttp.setConfig('api', { rev: 3, value: { enabled, port: 11435 } })
  rendered.coreHttp.localApi = { enabled, port: 11435, listening, keySet: false, ...(error && { error }) }
  return rendered
}

const puts = (http: Http): unknown[] =>
  coreWrites(http)
    .filter((write) => write.method === 'PUT' && write.path === path)
    .map((write) => write.body)

describe('LocalApiSettings', () => {
  it('is off by default, with its port and nothing to show', async () => {
    const { coreHttp } = show()

    expect(await screen.findByRole('switch', { name: 'Local API' })).not.toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Port' })).toHaveValue('11435')
    expect(screen.queryByRole('textbox', { name: 'Address' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show key' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('switch', { name: 'Local API' }))

    await waitFor(() => expect(puts(coreHttp)).toEqual([{ rev: 3, value: { enabled: true, port: 11435 } }]))
  })

  it('shows its address and that it is listening', async () => {
    show({ enabled: true, listening: true })

    expect(await screen.findByRole('textbox', { name: 'Address' })).toHaveValue('http://127.0.0.1:11435/v1')
    expect(screen.getByRole('button', { name: 'Copy address' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Listening')
  })

  it("shows core's reason when it can't listen", async () => {
    show({ enabled: true, error: 'Port 11435 is in use by another program.' })

    expect(await screen.findByRole('alert')).toHaveTextContent('Port 11435 is in use by another program.')
  })

  it('saves a new port on Enter', async () => {
    const { coreHttp } = show()

    const port = await screen.findByRole('textbox', { name: 'Port' })
    fireEvent.change(port, { target: { value: '12000' } })
    fireEvent.keyDown(port, { key: 'Enter' })

    await waitFor(() => expect(puts(coreHttp)).toEqual([{ rev: 3, value: { enabled: false, port: 12000 } }]))
  })

  it('says a port is too low, also to the box, and saves nothing', async () => {
    const { coreHttp } = show()

    const port = await screen.findByRole('textbox', { name: 'Port' })
    fireEvent.change(port, { target: { value: '80' } })
    fireEvent.keyDown(port, { key: 'Enter' })

    expect(screen.getByRole('alert')).toHaveTextContent('At least 1,024')
    expect(port).toHaveAccessibleDescription('At least 1,024')
    expect(puts(coreHttp)).toEqual([])
  })

  it('says it lowered a port to the maximum, and saves that on Enter', async () => {
    const { coreHttp } = show()

    const port = await screen.findByRole('textbox', { name: 'Port' })
    fireEvent.change(port, { target: { value: '99999' } })

    expect(port).toHaveValue('65535')
    expect(screen.getByRole('alert')).toHaveTextContent('At most 65,535')

    fireEvent.keyDown(port, { key: 'Enter' })

    expect(screen.queryByText('At most 65,535')).not.toBeInTheDocument()
    await waitFor(() => expect(puts(coreHttp)).toEqual([{ rev: 3, value: { enabled: false, port: 65535 } }]))
  })

  it('shows the key on request and hides it again', async () => {
    const { platform } = show({ enabled: true, listening: true })

    fireEvent.click(await screen.findByRole('button', { name: 'Show key' }))

    expect(await screen.findByRole('textbox', { name: 'API key' })).toHaveValue(key)
    expect(platform.apiKey).toHaveBeenCalledWith('show')

    fireEvent.click(screen.getByRole('button', { name: 'Hide key' }))

    expect(screen.queryByRole('textbox', { name: 'API key' })).not.toBeInTheDocument()
  })

  it('makes a new key only after Replace key', async () => {
    const { platform } = show({ enabled: true, listening: true })

    fireEvent.click(await screen.findByRole('button', { name: 'New key' }))
    expect(screen.getByText('Apps using the current key will stop working.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(platform.apiKey).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'New key' }))
    fireEvent.click(screen.getByRole('button', { name: 'Replace key' }))

    expect(await screen.findByRole('textbox', { name: 'API key' })).toHaveValue(key)
    expect(platform.apiKey).toHaveBeenCalledWith('new')
  })

  it("says so when the key can't be read", async () => {
    const { platform } = show({ enabled: true, listening: true })
    platform.apiKey.mockRejectedValueOnce(new Error('down'))

    fireEvent.click(await screen.findByRole('button', { name: 'Show key' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't read the key. Try again.")
  })

  it('has no key row on a host without a key', async () => {
    show({ enabled: true, listening: true, omit: ['apiKey'] })

    await screen.findByRole('textbox', { name: 'Address' })
    expect(screen.queryByRole('button', { name: 'Show key' })).not.toBeInTheDocument()
  })
})
