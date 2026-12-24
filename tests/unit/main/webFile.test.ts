// @vitest-environment node
import { EventEmitter } from 'node:events'
import type { ClientRequest } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nameInUrl, readWebFile } from '../../../src/main/browser/webFile'

const type = 'application/pdf'

function start(options: { maxBytes?: number; repeatable?: boolean; signal?: AbortSignal } = {}): {
  request: EventEmitter & { end: ReturnType<typeof vi.fn>; abort: ReturnType<typeof vi.fn> }
  signIn: ReturnType<typeof vi.fn>
  result: Promise<string>
  respond(status?: number, sent?: string): EventEmitter
} {
  const request = Object.assign(new EventEmitter(), { end: vi.fn(), abort: vi.fn() })
  const signIn = vi.fn((_info: unknown, first: boolean) => (first ? { user: 'page', password: 'pw' } : null))
  const result = readWebFile(
    { type, repeatable: options.repeatable ?? true },
    {
      request: request as unknown as ClientRequest,
      signIn,
      signal: options.signal ?? new AbortController().signal,
      maxBytes: options.maxBytes
    }
  ).then((bytes) => Buffer.from(bytes).toString())
  result.catch(() => undefined)
  return {
    request,
    signIn,
    result,
    respond(statusCode = 200, sent = type) {
      const response = Object.assign(new EventEmitter(), { statusCode, headers: { 'content-type': sent } })
      request.emit('response', response)
      return response
    }
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('a file from the web', () => {
  it('is put together from its parts', async () => {
    const { request, respond, result } = start()
    expect(request.end).toHaveBeenCalledOnce()
    const response = respond()
    response.emit('data', Buffer.from('one '))
    response.emit('data', Buffer.from('two'))
    response.emit('end')
    expect(await result).toBe('one two')
    expect(request.abort).not.toHaveBeenCalled()
  })

  it.each([
    ['a refusal', 403, type],
    ['another type than before', 200, 'text/html']
  ])('is not taken from %s', async (_name, status, sent) => {
    const { request, respond, result } = start()
    respond(status, sent)
    await expect(result).rejects.toThrow()
    expect(request.abort).toHaveBeenCalled()
  })

  it('stops when it grows too large', async () => {
    const { request, respond, result } = start({ maxBytes: 5 })
    const response = respond()
    response.emit('data', Buffer.from('12345'))
    response.emit('data', Buffer.from('6'))
    await expect(result).rejects.toThrow('too large')
    expect(request.abort).toHaveBeenCalled()
  })

  it('stops when the site says nothing for 30 s', async () => {
    vi.useFakeTimers()
    const { respond, result } = start()
    const response = respond()
    vi.advanceTimersByTime(29_000)
    response.emit('data', Buffer.from('1'))
    vi.advanceTimersByTime(29_000)
    response.emit('data', Buffer.from('2'))
    vi.advanceTimersByTime(30_000)
    await expect(result).rejects.toThrow('stopped answering')
  })

  it('stops when it is no longer wanted', async () => {
    const leaving = new AbortController()
    const { request, result } = start({ signal: leaving.signal })
    leaving.abort()
    await expect(result).rejects.toThrow('no longer wanted')
    expect(request.abort).toHaveBeenCalled()
  })

  it('is never asked for when it answered a form', async () => {
    const { request, result } = start({ repeatable: false })
    await expect(result).rejects.toThrow()
    expect(request.end).not.toHaveBeenCalled()
  })

  it('fails with the network, without an address', async () => {
    const { request, result } = start()
    request.emit('error', new Error('net::ERR_FAILED https://secret.example/'))
    await expect(result).rejects.toThrow(/^The file could not be loaded$/)
  })

  it("signs in to the relay once, and gives a site's own sign-in nothing", () => {
    const { request, signIn } = start()
    const answered = vi.fn()
    request.emit('login', { isProxy: true }, answered)
    request.emit('login', { isProxy: true }, answered)
    expect(answered.mock.calls).toEqual([['page', 'pw'], []])
    expect(signIn.mock.calls.map(([, first]) => first)).toEqual([true, false])
  })
})

it.each([
  ['https://a.test/docs/My%20paper.pdf?x=/y', 'My paper.pdf'],
  ['https://a.test/', 'a.test'],
  ['https://a.test/100%.pdf', '100%.pdf']
])('%s is called %s', (url, name) => {
  expect(nameInUrl(url)).toBe(name)
})
