import { downloadText } from './hfText'
import { formatSize } from './modelText'
import { Button } from '@app/ui/button'
import { Fold } from '@app/ui/Fold'
import type { RowDownload } from './useRowDownload'

/** The lines under a row: missing space, the too big question, why an action was refused or a download stopped. */
export function DownloadNotes({ download }: { download: RowDownload }): React.JSX.Element | null {
  const { item, name, problem } = download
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
          <div role="alert" className="mb-2.5 flex flex-col gap-2 rounded-md bg-muted/60 p-3 text-[13px]">
            <p>
              {name} is too big for your PC. It will probably be very slow or not work at all. Download it
              anyway?
            </p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => download.downloadAnyway()}>
                Download anyway
              </Button>
              <Button variant="ghost" size="sm" onClick={() => download.notNow()}>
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
