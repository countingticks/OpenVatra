// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createSources, type Sources } from '../../../src/main/core/sources'

type Request = (path: string, init?: RequestInit) => Promise<Response>

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const path = 'C:\\Users\\ana\\report.pdf'
const hash = 'a'.repeat(64)

describe('files on disk', () => {
  it('links an attachment with a PUT of its path and hash', async () => {
    const request = vi.fn<Request>(async () => new Response(null, { status: 204 }))

    await expect(createSources(request).link('a/1', path, hash)).resolves.toBeUndefined()
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/sources/a%2F1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, sha256: hash })
    })
  })

  it('opens a file with a POST of its path', async () => {
    const request = vi.fn<Request>(async () => json({ id: 's1', name: 'report.pdf', path, state: 'ok' }))

    expect(await createSources(request).open(path)).toEqual({ id: 's1', name: 'report.pdf', path })
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path })
    })
  })

  it('asks for the checked path with a GET', async () => {
    const request = vi.fn<Request>(async () => json({ path }))

    expect(await createSources(request).verified('a/1')).toBe(path)
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/sources/a%2F1/verified', { method: 'GET' })
  })

  const calls: [string, (sources: Sources) => Promise<unknown>][] = [
    ['link', (sources) => sources.link('a1', path, hash)],
    ['open', (sources) => sources.open(path)],
    ['verified', (sources) => sources.verified('a1')]
  ]

  it.each(calls)("%s rejects with core's message on a 404", async (_name, call) => {
    const request = vi.fn<Request>(async () =>
      json({ error: 'source_missing', message: 'The file is gone.' }, 404)
    )

    await expect(call(createSources(request))).rejects.toThrow('The file is gone.')
  })

  it.each(calls.slice(1))('%s rejects a body of another shape', async (_name, call) => {
    for (const response of [json({ id: 's1' }), json({ path: '' }), new Response('not json')]) {
      await expect(call(createSources(async () => response))).rejects.toThrow('core sent a malformed file')
    }
  })
})
