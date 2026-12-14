import { useRef, useState } from 'react'
import {
  useCancelDownloadMutation,
  usePauseDownloadMutation,
  useResumeDownloadMutation,
  useStartDownloadMutation,
  type StartDownload
} from '@app/core/generated'
import { failureReason } from './modelText'
import type { DownloadItem } from '@app/core/types'

export interface DownloadRow {
  /** For the buttons' accessible names and the question. */
  name: string
  start: StartDownload
  /** Its place in the download queue, if it has one. */
  item: DownloadItem | undefined
  /** Already on the PC before this download. */
  installed: boolean
  tooBig: boolean
  /** Space missing on the disk; 0 when there is room. */
  shortBytes: number
}

export interface RowDownload extends DownloadRow {
  /** The too big question is open. */
  asking: boolean
  /** Why the last action was refused. */
  problem: string | null
  /** Download was pressed: asks first when the model is too big. */
  download: () => void
  downloadAnyway: () => void
  notNow: () => void
  pause: () => void
  resume: () => void
  cancel: () => void
  /** The Download button, for the focus to come back to. */
  downloadButton: React.RefObject<HTMLButtonElement | null>
}

/** What a row with a download does: the question for a model too big, the four calls to core and why one was refused. */
export function useRowDownload(row: DownloadRow): RowDownload {
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const downloadButton = useRef<HTMLButtonElement>(null)

  const [startDownload] = useStartDownloadMutation()
  const [pauseDownload] = usePauseDownloadMutation()
  const [resumeDownload] = useResumeDownloadMutation()
  const [cancelDownload] = useCancelDownloadMutation()

  const { item } = row
  const act = (action: () => Promise<unknown>): void => {
    setProblem(null)
    setAsking(false)
    action().catch((error: unknown) => setProblem(failureReason(error)))
  }
  const start = (): void => act(() => startDownload({ startDownload: row.start }).unwrap())

  return {
    ...row,
    installed: row.installed || item?.state === 'done',
    asking,
    problem,
    download: () => {
      if (!row.tooBig) return start()
      setProblem(null)
      setAsking(true)
    },
    downloadAnyway: start,
    notNow: () => {
      setAsking(false)
      downloadButton.current?.focus()
    },
    pause: () => item && act(() => pauseDownload({ id: item.id }).unwrap()),
    resume: () => item && act(() => resumeDownload({ id: item.id }).unwrap()),
    cancel: () => item && act(() => cancelDownload({ id: item.id }).unwrap()),
    downloadButton
  }
}
