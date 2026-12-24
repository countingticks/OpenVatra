// core's relay, the only way out for the pages of the side panel. Main asks core with its own token, so the window
// never holds the password. Neither is ever logged. No Electron imports, so tests need only a fake `request`.
import { z } from 'zod'
import { coreErrorMessage } from './coreError'

export interface RelayClient {
  start(): Promise<{ port: number; password: string }>
  stop(): Promise<void>
}

const path = '/api/browser/relay'
const relaySchema = z.object({ port: z.number().int().min(1).max(65535), password: z.string().min(1) })

export function createRelayClient(
  request: (path: string, init?: RequestInit) => Promise<Response>
): RelayClient {
  return {
    async start() {
      const response = await request(path, { method: 'POST' })
      if (!response.ok) throw new Error(await coreErrorMessage(response))
      const body = relaySchema.safeParse(await response.json().catch(() => null))
      if (!body.success) throw new Error('core sent a malformed relay')
      return body.data
    },
    async stop() {
      const response = await request(path, { method: 'DELETE' })
      if (!response.ok) throw new Error(await coreErrorMessage(response))
    }
  }
}
