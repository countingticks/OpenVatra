// The local API key for Settings: main asks core with its own token, so the window never holds that token. The key
// is never logged. No Electron imports, so tests need only a fake `request`.
import { z } from 'zod'
import type { ApiKeyAction } from '../../shared/ipc'
import { coreErrorMessage } from './coreError'

export interface LocalApiKey {
  get(action: ApiKeyAction): Promise<string>
}

const keySchema = z.object({ key: z.string().min(1) })

export function createLocalApiKey(
  request: (path: string, init?: RequestInit) => Promise<Response>
): LocalApiKey {
  return {
    async get(action) {
      const response = await request('/api/api/key', { method: action === 'show' ? 'GET' : 'POST' })
      if (!response.ok) throw new Error(await coreErrorMessage(response))
      const body = keySchema.safeParse(await response.json().catch(() => null))
      if (!body.success) throw new Error('core sent a malformed key')
      return body.data.key
    }
  }
}
