// A download that is only used when it is the file we expect. Standard library only: the Go job of CI has no
// node_modules.
/* eslint-disable @typescript-eslint/explicit-function-return-type -- a plain JS script, its types are in downloadVerified.d.mts */
import { createHash } from 'node:crypto'

const tries = 3

/** The file's bytes. Tries 3 times; throws when it can't be fetched or its SHA-256 differs. */
export async function downloadVerified(url, sha256, { fetch: request = fetch, timeoutMs = 60_000 } = {}) {
  const bytes = await download(url, request, timeoutMs)
  // Not tried again: a file that arrived whole and differs has been swapped, not lost on the way.
  const actual = createHash('sha256').update(bytes).digest('hex')
  if (actual !== sha256) {
    const name = url.slice(url.lastIndexOf('/') + 1)
    throw new Error(`Checksum mismatch for ${name}: expected ${sha256}, got ${actual}`)
  }
  return bytes
}

async function download(url, request, timeoutMs) {
  let failure
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      // The signal also ends a body that stops arriving.
      const response = await request(url, { signal: AbortSignal.timeout(timeoutMs) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      failure = error
    }
  }
  throw new Error(`Download failed: ${url}: ${failure.message}`, { cause: failure })
}
