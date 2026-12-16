import { downloadText } from './hfText'
import { formatSize } from './modelText'
import { Button } from '@app/ui/button'
import { Fold } from '@app/ui/Fold'
import type { RowDownload } from './useRowDownload'

/** The lines under a row: missing space, the too big question, why an action was refused or a download stopped. */
export function DownloadNotes({ download }: { download: RowDownload }): React.JSX.Element | null {
  const { item, problem } = download
  const canStart = !item && !download.installed
  const stopped = item?.state === 'error'
  if (!canStart && !problem && !stopped) return null

  const question = download.asking && canStart
  return (
    <div className="text-[12.5px]">
      {canStart && download.shortBytes > 0 && (
        <p role="alert" className="pb-2.5 text-destructive">
          Not enough free space: about {formatSize(download.shortBytes)} more is needed.
        </p>
      )}
      <Fold open={question}>
        {question ? (
          <div
            role="alert"
            className="mb-2.5 flex items-center justify-between gap-4 rounded-md bg-muted/50 p-3 text-sm select-none"
          >
            <p className="min-w-0">Too big for your PC. It may not work.</p>
            <div className="flex shrink-0 gap-2">
              <Button variant="destructive" size="sm" onClick={() => download.downloadAnyway()}>
                Download anyway
              </Button>
              <Button variant="outline" size="sm" onClick={() => download.notNow()}>
                Not now
              </Button>
            </div>
          </div>
        ) : null}
      </Fold>
      {(problem || stopped) && (
        <p role="alert" className="pb-2.5 text-destructive">
          {problem ?? (item ? downloadText(item) : '')}
        </p>
      )}
    </div>
  )
}
