// @vitest-environment node
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { downloadVerified } from '../../../scripts/downloadVerified.mjs'

const url = 'https://example.test/files/eng.traineddata'
const bytes = new TextEncoder().encode('the file')
const hash = createHash('sha256').update(bytes).digest('hex')

describe('downloadVerified', () => {
  it('gives the bytes of a file with the right hash, after one call', async () => {
    const fetch = vi.fn(async () => new Response(bytes))

    await expect(downloadVerified(url, hash, { fetch })).resolves.toEqual(bytes)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('refuses a swapped file by its SHA-256, after one call', async () => {
    const fetch = vi.fn(async () => new Response('another file'))

    await expect(downloadVerified(url, hash, { fetch })).rejects.toThrow(
      `Checksum mismatch for eng.traineddata: expected ${hash}, got `
    )
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('tries again after a 503 and a network error, and gives the file on the third call', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response(bytes))

    await expect(downloadVerified(url, hash, { fetch })).resolves.toEqual(bytes)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('throws with the address after three failures', async () => {
    const fetch = vi.fn(async () => new Response('busy', { status: 503 }))

    await expect(downloadVerified(url, hash, { fetch })).rejects.toThrow(url)
    expect(fetch).toHaveBeenCalledTimes(3)
  })
})
