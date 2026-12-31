import { useState } from 'react'
import type { DownloadItem } from '@app/core/types'

/** With more than this on the disk, throwing a download away is asked about first. */
export const askAboveBytes = 100 * 1024 ** 2

export interface CancelQuestion {
  /** What was on the disk when it was asked; null while no question is open. */
  bytes: number | null
  /** Cancel was pressed: asks first, or cancels at once when little would be lost. */
  press: () => void
  confirm: () => void
  keep: () => void
}

export function useCancelQuestion(item: DownloadItem | undefined, cancel: () => void): CancelQuestion {
  const [asked, setAsked] = useState<number | null>(null)
  // Closed for good, not only hidden: a check that fails afterwards must not bring the question back.
  const over = !item || item.state === 'verifying' || item.state === 'done'
  if (over && asked !== null) setAsked(null)

  return {
    bytes: over ? null : asked,
    press: () => {
      if (!item) return
      if (item.bytes <= askAboveBytes) return cancel()
      setAsked((was) => was ?? item.bytes)
    },
    confirm: () => {
      setAsked(null)
      cancel()
    },
    keep: () => setAsked(null)
  }
}
