import { useRef, useState } from 'react'
import {
  useCancelDownloadMutation,
  usePauseDownloadMutation,
  useResumeDownloadMutation,
  useStartDownloadMutation,
  type StartDownload
} from '@app/core/generated'
import { failureReason } from './modelText'
import { useCancelQuestion, type CancelQuestion } from './useCancelQuestion'
import type { DownloadItem } from '@app/core/types'

export interface DownloadRow {
  /** For the buttons' accessible names. */
  name: string
  start: StartDownload
  /** Its place in the download queue, if it has one. */
  item: DownloadItem | undefined
  /** Already on the PC before this download. */
  installed: boolean
  tooBig: boolean
  /** Space missing on the disk; 0 when there is room. */
  shortBytes: number
  /** The too big question is open on this row. The list holds it, so only one is open at a time. */
  asking: boolean
  /** Opens the question on this row, or closes whichever is open. */
  onAsking: (open: boolean) => void
}

export interface RowDownload extends DownloadRow {
  /** Why the last action was refused. */
  problem: string | null
  /** Download was pressed: asks first when the model is too big. */
  download: () => void
  downloadAnyway: () => void
  notNow: () => void
  pause: () => void
  resume: () => void
  /** Cancel was pressed: asks first when much is already on the disk. */
  cancel: () => void
  cancelQuestion: CancelQuestion
  /** The Cancel button, for the focus to come back to. */
  cancelButton: React.RefObject<HTMLButtonElement | null>
  /** The Download button, for the focus to come back to. */
  downloadButton: React.RefObject<HTMLButtonElement | null>
}

/** What a row with a download does: the question for a model too big, the four calls to core and why one was refused. */
export function useRowDownload(row: DownloadRow): RowDownload {
  const [problem, setProblem] = useState<string | null>(null)
  const downloadButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)

  const [startDownload] = useStartDownloadMutation()
  const [pauseDownload] = usePauseDownloadMutation()
  const [resumeDownload] = useResumeDownloadMutation()
  const [cancelDownload] = useCancelDownloadMutation()

  const { item, onAsking } = row
  const act = (action: () => Promise<unknown>): void => {
    setProblem(null)
    onAsking(false)
    action().catch((error: unknown) => setProblem(failureReason(error)))
  }
  const start = (): void => act(() => startDownload({ startDownload: row.start }).unwrap())
  const question = useCancelQuestion(item, () => {
    if (item) act(() => cancelDownload({ id: item.id }).unwrap())
  })

  return {
    ...row,
    installed: row.installed || item?.state === 'done',
    problem,
    download: () => {
      if (!row.tooBig) return start()
      setProblem(null)
      onAsking(true)
    },
    downloadAnyway: start,
    notNow: () => {
      onAsking(false)
      downloadButton.current?.focus()
    },
    pause: () => {
      question.keep()
      if (item) act(() => pauseDownload({ id: item.id }).unwrap())
    },
    resume: () => {
      question.keep()
      if (item) act(() => resumeDownload({ id: item.id }).unwrap())
    },
    cancel: () => {
      onAsking(false)
      question.press()
    },
    cancelQuestion: question,
    cancelButton,
    downloadButton
  }
}
