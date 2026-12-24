import { useEffect, useState } from 'react'
import { useStore } from 'react-redux'
import { selectConnection } from '@app/core/connectionSlice'
import type { CoreConnection } from '@shared/core'
import type { RootState } from '@app/store/store'

export type SourceBytes =
  | { status: 'loading' }
  | { status: 'ok'; data: ArrayBuffer }
  /** It isn't where it was, or it is another file now. */
  | { status: 'lost' }
  | { status: 'failed' }

const loading: SourceBytes = { status: 'loading' }

async function readSource(
  connection: CoreConnection | null,
  id: string,
  signal: AbortSignal
): Promise<SourceBytes> {
  if (connection === null) return { status: 'failed' }
  const response = await fetch(`${connection.baseUrl}/api/sources/${encodeURIComponent(id)}/content`, {
    headers: { Authorization: `Bearer ${connection.token}` },
    signal
  })
  if (response.ok) return { status: 'ok', data: await response.arrayBuffer() }
  const { error } = (await response.json()) as { error?: unknown }
  return { status: error === 'source_missing' || error === 'source_changed' ? 'lost' : 'failed' }
}

/**
 * A file's content, read from the disk by core. It is held here and not in Redux, so it goes with the view. A larger
 * `reload` reads it again; until that is done, the content from before stays.
 */
export function useSourceBytes(id: string, reload: number): SourceBytes {
  const store = useStore<RootState>()
  const [answer, setAnswer] = useState<{ id: string; bytes: SourceBytes } | null>(null)

  useEffect(() => {
    const leaving = new AbortController()
    readSource(selectConnection(store.getState()), id, leaving.signal)
      .catch((error: unknown): SourceBytes => {
        if (!leaving.signal.aborted) console.error('Could not read a file', error)
        return { status: 'failed' }
      })
      .then((bytes) => {
        if (!leaving.signal.aborted) setAnswer({ id, bytes })
      })
    return () => leaving.abort()
  }, [id, reload, store])

  return answer?.id === id ? answer.bytes : loading
}
