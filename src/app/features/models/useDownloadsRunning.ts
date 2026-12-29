import { selectConnection } from '@app/core/connectionSlice'
import { coreApi } from '@app/core/coreApi'
import type { DownloadItem } from '@app/core/types'
import { useAppSelector } from '@app/store/hooks'

export const isRunning = ({ state }: DownloadItem): boolean =>
  state === 'queued' || state === 'downloading' || state === 'verifying'

/**
 * Whether the title bar has its ring. Read from the cache, which the ring keeps filled, as one boolean: progress comes
 * several times a second and must not render the shell or the chat.
 */
export function useDownloadsRunning(): boolean {
  return useAppSelector(
    (state) =>
      selectConnection(state) !== null &&
      (coreApi.endpoints.listDownloads.select()(state).data?.items.some(isRunning) ?? false)
  )
}
