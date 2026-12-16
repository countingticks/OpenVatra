import type { DownloadItem } from '@app/core/types'
import type { MascotState } from '@app/ui/mascot/animation'

/** What Ember shows for the card's one progress (from welcomeProgress). */
export function welcomeEmber(item: DownloadItem | undefined): { state: MascotState; progress?: number } {
  if (!item) return { state: 'idle' }
  switch (item.state) {
    case 'paused':
      return { state: 'sleeping' }
    case 'error':
      return { state: 'error' }
    // 1 makes Ember play the ready burst, then idle.
    case 'done':
      return { state: 'loading', progress: 1 }
    default: {
      // Never 1 here: verifying has all its bytes, and the burst must wait for the check to end.
      const share = item.total > 0 ? item.bytes / item.total : 0
      return share > 0 && share < 1 ? { state: 'loading', progress: share } : { state: 'loading' }
    }
  }
}
