// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createRelayClient } from '../../../src/main/core/relayClient'

type Request = (path: string, init?: RequestInit) => Promise<Response>

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('relay client', () => {
  it('starts the relay with a POST', async () => {
    const request = vi.fn<Request>(async () => json({ port: 5123, password: 'pw' }))

    expect(await createRelayClient(request).start()).toEqual({ port: 5123, password: 'pw' })
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/browser/relay', { method: 'POST' })
  })

  it('stops it with a DELETE', async () => {
    const request = vi.fn<Request>(async () => new Response(null, { status: 204 }))

    await expect(createRelayClient(request).stop()).resolves.toBeUndefined()
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/browser/relay', { method: 'DELETE' })
  })

  it.each(['start', 'stop'] as const)("rejects %s with core's message on an error", async (call) => {
    const request = vi.fn<Request>(async () =>
      json({ error: 'relay_failed', message: 'no relay today' }, 500)
    )

    await expect(createRelayClient(request)[call]()).rejects.toThrow('no relay today')
  })

  it.each([
    { name: 'no password', answer: () => json({ port: 5123 }) },
    { name: 'an empty password', answer: () => json({ port: 5123, password: '' }) },
    { name: 'a port that is none', answer: () => json({ port: 0, password: 'pw' }) },
    { name: 'no JSON', answer: () => new Response('hello') }
  ])('rejects an answer with $name', async ({ answer }) => {
    const request = vi.fn<Request>(async () => answer())

    await expect(createRelayClient(request).start()).rejects.toThrow('core sent a malformed relay')
  })
})
