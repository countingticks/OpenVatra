import { downloadText } from './hfText'
import { formatSize } from './modelText'
import { CancelRowQuestion } from './CancelRowQuestion'
import { RowQuestion } from './RowQuestion'
import type { RowDownload } from './useRowDownload'

/** The lines under a row: missing space, the too big question, why an action was refused or a download stopped. */
export function DownloadNotes({ download }: { download: RowDownload }): React.JSX.Element | null {
  const { item, problem, cancelButton } = download
  const canStart = !item && !download.installed
  const stopped = item?.state === 'error'
  const { bytes: cancelBytes } = download.cancelQuestion
  if (!canStart && !problem && !stopped && cancelBytes === null) return null

  const question = download.asking && canStart
  return (
    <div className="text-[12.5px]">
      {canStart && download.shortBytes > 0 && (
        <p role="alert" className="pb-2.5 text-destructive">
          Not enough free space: about {formatSize(download.shortBytes)} more is needed.
        </p>
      )}
      {question && (
        <div className="mb-2.5">
          <RowQuestion
            yes="Download anyway"
            no="Not now"
            onYes={() => download.downloadAnyway()}
            onNo={() => download.notNow()}
          >
            <p className="min-w-0">Too big for your PC. It may not work.</p>
          </RowQuestion>
        </div>
      )}
      {cancelBytes !== null && (
        <div className="mb-2.5">
          <CancelRowQuestion question={download.cancelQuestion} cancelButton={cancelButton} />
        </div>
      )}
      {(problem || stopped) && (
        <p role="alert" className="pb-2.5 text-destructive">
          {problem ?? (item ? downloadText(item) : '')}
        </p>
      )}
    </div>
  )
}
