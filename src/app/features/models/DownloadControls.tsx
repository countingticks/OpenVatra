import { Button } from '@app/ui/button'
import { DownloadBar } from './DownloadBar'
import { downloadPercent } from './hfText'
import { progressText } from './setupText'
import type { DownloadItem } from '@app/core/types'

/** Download / progress + Cancel / Resume for the welcome card's model. */
interface DownloadControlsProps {
  item: DownloadItem | undefined
  disabled: boolean
  onDownload: () => void
  onCancel: () => void
  onResume: () => void
}

export function DownloadControls({
  item,
  disabled,
  onDownload,
  onCancel,
  onResume
}: DownloadControlsProps): React.JSX.Element {
  if (!item) {
    return (
      <Button onClick={onDownload} disabled={disabled}>
        Download
      </Button>
    )
  }
  if (item.state === 'done') return <p role="status">Almost ready…</p>

  const stuck = item.state === 'paused' || item.state === 'error'
  return (
    <div className="flex w-full flex-col items-center gap-2">
      {!stuck && <DownloadBar percent={downloadPercent(item)} className="w-full" />}
      <p className="text-sm" role="status">
        {item.state === 'paused' && `Paused · ${progressText(item)}`}
        {item.state === 'error' && `The download stopped: ${item.error ?? 'something went wrong'}`}
        {item.state === 'queued' && 'Waiting to start…'}
        {item.state === 'verifying' && 'Checking the download…'}
        {item.state === 'downloading' && progressText(item)}
      </p>
      <div className="flex gap-2">
        {stuck && <Button onClick={onResume}>{item.state === 'error' ? 'Try again' : 'Resume'}</Button>}
        {item.state !== 'verifying' && (
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </div>
  )
}
