import { Button } from '@app/ui/button'
import { cn } from '@app/lib/utils'
import type { DownloadItem } from '@app/core/types'
import { DownloadBar } from './DownloadBar'
import { downloadPercent } from './hfText'
import { progressText, stoppedReason } from './setupText'

interface DownloadLineProps {
  /** The one progress of the model and the engine (from welcomeProgress). */
  item: DownloadItem
  name: string
  onPause: () => void
  onResume: () => void
  onCancel: () => void
}

/** The box while a model downloads: its name and status, the bar, and the buttons for what can be done. */
export function DownloadLine({
  item,
  name,
  onPause,
  onResume,
  onCancel
}: DownloadLineProps): React.JSX.Element {
  const reason = stoppedReason(item)
  const checking = item.state === 'verifying' || item.state === 'done'
  const stopped = reason !== null

  let status: React.ReactNode
  if (stopped) status = `Stopped: ${reason}`
  else if (item.state === 'queued') status = 'Waiting…'
  else if (checking) status = <span className="sweep">Checking…</span>
  else if (item.state === 'paused') status = `Paused · ${progressText({ ...item, speed: 0 })}`
  else status = progressText(item)

  return (
    <>
      <div className="flex h-11 min-w-0 flex-1 flex-col justify-center gap-[7px] px-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate text-[13.5px] leading-[19px] font-medium" title={name}>
            {name}
          </span>
          <span
            role="status"
            className={cn(
              'shrink-0 text-xs text-muted-foreground tabular-nums',
              stopped && 'text-destructive select-text'
            )}
          >
            {status}
          </span>
        </div>
        <DownloadBar percent={item.state === 'done' ? 100 : downloadPercent(item)} />
      </div>
      <div data-actions className="flex shrink-0 items-center gap-1 pl-1">
        {(item.state === 'queued' || item.state === 'downloading') && (
          <Button variant="ghost" size="sm" aria-label={`Pause ${name}`} onClick={onPause}>
            Pause
          </Button>
        )}
        {(item.state === 'paused' || item.state === 'error') && (
          <Button size="sm" aria-label={`${stopped ? 'Try again' : 'Resume'} ${name}`} onClick={onResume}>
            {stopped ? 'Try again' : 'Resume'}
          </Button>
        )}
        {!checking && (
          <Button variant="ghost" size="sm" aria-label={`Cancel ${name}`} onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </>
  )
}
