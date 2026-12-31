import { DownloadBar } from './DownloadBar'
import { downloadPercent, speedProgress } from './hfText'
import { Button } from '@app/ui/button'
import type { RowDownload } from './useRowDownload'

const text = 'text-[12.5px] tabular-nums text-muted-foreground'

/** The right end of a row: Download, the progress of its download with what can be done, or Installed. */
export function DownloadSlot({ download }: { download: RowDownload }): React.JSX.Element {
  const { name, item, shortBytes, downloadButton, cancelButton } = download

  if (download.installed) return <span className={text}>Installed</span>

  if (!item) {
    return (
      <Button
        ref={downloadButton}
        variant="outline"
        size="sm"
        aria-label={`Download ${name}`}
        disabled={shortBytes > 0}
        onClick={() => download.download()}
      >
        Download
      </Button>
    )
  }

  const cancel = (
    <Button
      ref={cancelButton}
      variant="ghost"
      size="sm"
      aria-label={`Cancel ${name}`}
      onClick={() => download.cancel()}
    >
      Cancel
    </Button>
  )
  const progress = (
    <>
      <span title={speedProgress(item)} className="w-[84px]">
        <DownloadBar percent={downloadPercent(item)} />
      </span>
      <span aria-hidden title={speedProgress(item)} className={text}>
        {downloadPercent(item)}%
      </span>
    </>
  )

  switch (item.state) {
    case 'queued':
      return (
        <span className="flex items-center gap-1.5">
          <span className={text}>Waiting…</span>
          <Button variant="ghost" size="sm" aria-label={`Pause ${name}`} onClick={() => download.pause()}>
            Pause
          </Button>
          {cancel}
        </span>
      )
    case 'downloading':
      return (
        <span className="flex items-center gap-1.5">
          {progress}
          <Button variant="ghost" size="sm" aria-label={`Pause ${name}`} onClick={() => download.pause()}>
            Pause
          </Button>
          {cancel}
        </span>
      )
    case 'verifying':
      return (
        <span className={text}>
          <span className="sweep">Checking…</span>
        </span>
      )
    case 'paused':
      return (
        <span className="flex items-center gap-1.5">
          {progress}
          <Button variant="ghost" size="sm" aria-label={`Resume ${name}`} onClick={() => download.resume()}>
            Resume
          </Button>
          {cancel}
        </span>
      )
    case 'error':
      return (
        <span className="flex items-center gap-1.5">
          <span className="text-[12.5px] text-destructive">Stopped</span>
          <Button variant="ghost" size="sm" aria-label={`Resume ${name}`} onClick={() => download.resume()}>
            Try again
          </Button>
          {cancel}
        </span>
      )
    case 'done':
      return <span className={text}>Installed</span>
  }
}
