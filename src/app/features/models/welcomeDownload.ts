import type { DownloadItem } from '@app/core/types'

/** The model download the page shows; never the engine. */
export function welcomeDownload(downloads: readonly DownloadItem[]): DownloadItem | undefined {
  const models = downloads.filter((item) => item.id !== 'engine-cuda' && item.state !== 'done')
  return (
    models.find((item) => item.state === 'downloading' || item.state === 'verifying') ??
    // A queued one waits behind the engine, so it is the one that is moving.
    models.find((item) => item.state === 'queued') ??
    models[0]
  )
}
