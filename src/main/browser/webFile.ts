// A file a web page's address answered with, read again for the panel to show. It stays in memory: nothing is written to
// disk and nothing in it is opened here. Nothing here logs an address.
import type { AuthInfo, ClientRequest, IncomingMessage } from 'electron'

/** What the session saw of the file before it cancelled the answer. */
export interface AnsweredFile {
  url: string
  /** What the site calls it; plain text, chosen by the site. */
  name: string
  /** Its Content-Type, as it was sent. */
  type: string
  /** It answered a plain request, so asking again gives the same. */
  repeatable: boolean
}

/** As much as a file on the disk may have (core's userfile.MaxSize). */
export const maxFileBytes = 100 * 1024 * 1024
const idleLimitMs = 30_000

interface ReadDeps {
  request: ClientRequest
  signIn(info: AuthInfo, firstAttempt: boolean): { user: string; password: string } | null
  signal: AbortSignal
  maxBytes?: number
}

/** Rejects unless the answer is the file again: a link that worked once may give a sign-in page the next time. */
export function readWebFile(
  { type, repeatable }: Pick<AnsweredFile, 'type' | 'repeatable'>,
  { request, signIn, signal, maxBytes = maxFileBytes }: ReadDeps
): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined
    const settle = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
    }
    const fail = (message: string): void => {
      settle()
      reject(new Error(message))
      request.abort()
    }
    const onAbort = (): void => fail('The file is no longer wanted')
    const waitOn = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => fail('The site stopped answering'), idleLimitMs)
    }

    // Also after the end: an error nobody listens to would end the app.
    request.on('error', () => fail('The file could not be loaded'))
    if (signal.aborted) return onAbort()
    if (!repeatable) return fail('The file can not be asked for again')
    signal.addEventListener('abort', onAbort)

    let attempts = 0
    request.on('login', (info, callback) => {
      const answer = signIn(info, attempts++ === 0)
      if (answer) callback(answer.user, answer.password)
      else callback()
    })
    request.on('response', (response: IncomingMessage) => {
      response.on('error', () => fail('The file could not be loaded'))
      response.on('aborted', () => fail('The file could not be loaded'))
      if (response.statusCode < 200 || response.statusCode > 299) return fail('The site refused the file')
      if (headerText(response.headers['content-type']) !== type) return fail('The site sent something else')

      const chunks: Buffer[] = []
      let size = 0
      response.on('data', (chunk) => {
        waitOn()
        size += chunk.length
        if (size > maxBytes) return fail('The file is too large')
        chunks.push(chunk)
      })
      response.on('end', () => {
        settle()
        const bytes = new Uint8Array(size)
        let at = 0
        for (const chunk of chunks) {
          bytes.set(chunk, at)
          at += chunk.length
        }
        resolve(bytes.buffer)
      })
    })
    waitOn()
    request.end()
  })
}

/** A header's values as one text. */
export const headerText = (values: string | string[] | undefined): string => [values ?? []].flat().join(', ')

/** The last part of an address, as a file's name; the host when it has none. */
export function nameInUrl(url: string): string {
  const { pathname, hostname } = new URL(url)
  const last = pathname.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(last) || hostname
  } catch {
    return last
  }
}
