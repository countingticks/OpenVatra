// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createLocalApiKey } from '../../../src/main/core/localApiKey'

type Request = (path: string, init?: RequestInit) => Promise<Response>

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('local API key', () => {
  it('shows the current key with a GET', async () => {
    const request = vi.fn<Request>(async () => json({ key: 'ov-abc' }))

    expect(await createLocalApiKey(request).get('show')).toBe('ov-abc')
    expect(request).toHaveBeenCalledWith('/api/api/key', { method: 'GET' })
  })

  it('replaces the key with a POST', async () => {
    const request = vi.fn<Request>(async () => json({ key: 'ov-new' }))

    expect(await createLocalApiKey(request).get('new')).toBe('ov-new')
    expect(request).toHaveBeenCalledWith('/api/api/key', { method: 'POST' })
  })

  it("rejects with core's message when core refuses", async () => {
    const request = vi.fn<Request>(async () => json({ error: 'forbidden', message: 'not for you' }, 403))

    await expect(createLocalApiKey(request).get('show')).rejects.toThrow('not for you')
  })

  it('rejects a body without a key', async () => {
    const request = vi.fn<Request>(async () => json({}))

    await expect(createLocalApiKey(request).get('show')).rejects.toThrow('core sent a malformed key')
  })
})
