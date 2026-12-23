// Where the user's files are on disk. Main asks core with its own token, so the window can only name an id. Nothing
// here logs a path. No Electron imports, so tests need only a fake `request`.
import { z } from 'zod'
import { coreErrorMessage } from './coreError'

export interface Sources {
  /** Tells core where an attached file is; core stores it only if the file there has that hash. */
  link(attachmentId: string, path: string, sha256: string): Promise<void>
  /** Registers a file the user picked; its id lasts until core stops. */
  open(path: string): Promise<{ id: string; name: string; path: string }>
  /** The file's path, which core gives only after checking the file again. */
  verified(id: string): Promise<string>
}

const openedSchema = z.object({ id: z.string().min(1), name: z.string().min(1), path: z.string().min(1) })
const verifiedSchema = z.object({ path: z.string().min(1) })

async function answer<T>(response: Response, schema: z.ZodType<T>): Promise<T> {
  if (!response.ok) throw new Error(await coreErrorMessage(response))
  const body = schema.safeParse(await response.json().catch(() => null))
  if (!body.success) throw new Error('core sent a malformed file')
  return body.data
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body)
})

export function createSources(request: (path: string, init?: RequestInit) => Promise<Response>): Sources {
  return {
    async link(attachmentId, path, sha256) {
      const response = await request(
        `/api/sources/${encodeURIComponent(attachmentId)}`,
        json('PUT', { path, sha256 })
      )
      if (!response.ok) throw new Error(await coreErrorMessage(response))
    },
    async open(path) {
      return answer(await request('/api/sources', json('POST', { path })), openedSchema)
    },
    async verified(id) {
      const response = await request(`/api/sources/${encodeURIComponent(id)}/verified`, { method: 'GET' })
      return (await answer(response, verifiedSchema)).path
    }
  }
}
