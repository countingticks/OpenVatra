// Plain-language words for the welcome page. No technical terms: see the copy rules in SPEC-setup.md.
import type { DownloadItem } from '@app/core/types'
import type { CatalogEntry } from './catalogView'

const gigabytes = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1)

/** core keeps this much free on the drive after a download (`diskSpare`). */
const spareBytes = 2 * 1024 ** 3

/** "3.0 of 6.7 GB · 2 min left"; the time is left out until a speed is known. */
export function progressText(item: DownloadItem): string {
  const sizes = `${gigabytes(item.bytes)} of ${gigabytes(item.total)} GB`
  if (item.speed <= 0) return sizes
  const seconds = (item.total - item.bytes) / item.speed
  return `${sizes} · ${seconds < 60 ? 'less than 1 min' : `${Math.ceil(seconds / 60)} min`} left`
}

/** Why a download stopped by itself, starting in lower case; null while it runs or when the user paused it. */
export function stoppedReason(item: DownloadItem): string | null {
  // core reports a lost connection as paused, with its reason.
  const reason =
    item.state === 'error'
      ? (item.error ?? 'something went wrong')
      : item.state === 'paused' && item.error
        ? item.error
        : null
  return reason === null ? null : reason.charAt(0).toLowerCase() + reason.slice(1)
}

/** Space missing for a model, with the engine that comes along; 0 when there is room or the space is unknown. */
export function shortOfSpace(entry: CatalogEntry, engineBytes: number, diskFreeBytes: number | null): number {
  if (engineBytes === 0) return entry.diskShortBytes
  if (entry.diskShortBytes > 0) return entry.diskShortBytes + engineBytes
  if (diskFreeBytes === null) return 0
  return Math.max(0, entry.sizeBytes + engineBytes + spareBytes - diskFreeBytes)
}
