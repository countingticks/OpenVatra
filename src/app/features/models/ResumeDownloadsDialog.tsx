import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button } from '@app/ui/button'
import { useCancelDownloadMutation, useResumeDownloadMutation } from '@app/core/generated'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@app/ui/dialog'
import { useCoreState } from '@app/core/useCoreState'
import { capitalized } from '@app/lib/capitalized'
import { showMessage } from '@app/ui/messages'
import { useAppSelector } from '@app/store/hooks'
import { selectRoute } from '@app/store/uiSlice'
import { DownloadBar } from './DownloadBar'
import { downloadName } from './downloadName'
import { downloadPercent } from './hfText'
import { failureCode, failureReason, formatSize } from './modelText'
import { progressText } from './setupText'
import { askAboveBytes } from './useCancelQuestion'
import { useSetup } from './useSetup'
import { useShowWelcome } from './useShowWelcome'
import { welcomeDownload } from './welcomeDownload'
import type { DownloadItem } from '@app/core/types'

/**
 * Once per start: if downloads were left unfinished by the last run, offers to continue or discard them. "Left over" means
 * paused in the first non-empty queue we see. A download that pauses later in this run (lost connection) must have
 * been active before, so the queue was already non-empty and nothing is offered for it. What the welcome page shows
 * (its download and the engine, which its Resume continues too) is left out while that page is on screen.
 */
export function ResumeDownloadsDialog(): React.JSX.Element | null {
  const ready = useCoreState()?.status === 'ready'
  const { catalog, downloads } = useSetup()
  const showWelcome = useShowWelcome()
  // The page replaces a new chat and a project's page; a saved chat is read without it.
  const pageRoute = useAppSelector((state) => !selectRoute(state).chatId)
  const decided = useRef(false)
  const [offered, setOffered] = useState<DownloadItem[]>([])
  const [resumeDownload] = useResumeDownloadMutation()
  const [cancelDownload] = useCancelDownloadMutation()
  const resumeButton = useRef<HTMLButtonElement>(null)
  const discardButton = useRef<HTMLButtonElement>(null)
  const keepButton = useRef<HTMLButtonElement>(null)
  // The question before discarding stands in place of the offer.
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    // The catalog is needed for the names; wait for it so the dialog never shows raw ids.
    if (decided.current || !ready || !catalog || downloads.length === 0 || showWelcome === null) return
    decided.current = true
    const onPage = showWelcome && pageRoute ? welcomeDownload(downloads) : undefined
    setOffered(
      downloads.filter(
        (item) => item.state === 'paused' && !(onPage && (item.id === onPage.id || item.id === 'engine-cuda'))
      )
    )
  }, [ready, catalog, downloads, showWelcome, pageRoute])

  if (offered.length === 0) return null

  const [first] = offered
  const single = offered.length === 1
  const offeredBytes = offered.reduce((sum, item) => sum + item.bytes, 0)

  /** The buttons change under the focus, so it is given to the one that stands for the way back. */
  function ask(open: boolean): void {
    flushSync(() => setAsking(open))
    const next = open ? keepButton : discardButton
    next.current?.focus()
  }

  function discard(): void {
    for (const item of offered) {
      // One that was resumed elsewhere or finished meanwhile stays.
      if (!downloads.some((now) => now.id === item.id && now.state === 'paused')) continue
      cancelDownload({ id: item.id })
        .unwrap()
        .catch((error: unknown) => {
          console.error('Could not discard a download', error)
          const code = failureCode(error)
          // It is gone already.
          if (code === 'no_download' || code === 'unknown_model') return
          showMessage({ text: capitalized(failureReason(error)), error: true })
        })
    }
    setOffered([])
  }

  function resume(): void {
    for (const item of offered) {
      resumeDownload({ id: item.id })
        .unwrap()
        .catch((error: unknown) => {
          console.error('Could not resume a download', error)
          // It runs already.
          if (failureCode(error) === 'not_paused') return
          showMessage({ text: capitalized(failureReason(error)), error: true })
        })
    }
    setOffered([])
  }

  return (
    <Dialog open onOpenChange={(open) => !open && setOffered([])}>
      <DialogContent
        showCloseButton={false}
        initialFocus={resumeButton}
        className="flex flex-col gap-4 sm:max-w-[420px]"
      >
        <DialogTitle>
          {!asking
            ? 'Finish downloading?'
            : single
              ? 'Delete this unfinished download?'
              : 'Delete unfinished downloads?'}
        </DialogTitle>
        {asking ? (
          <>
            <DialogDescription>
              {single
                ? `${downloadName(first!, catalog)}: ${formatSize(offeredBytes)} already downloaded.`
                : `${formatSize(offeredBytes)} already downloaded, in ${offered.length} downloads.`}
            </DialogDescription>
            <DialogFooter key="question" className="mx-0 mb-0 border-t-0 bg-transparent p-0">
              <Button ref={keepButton} variant="outline" onClick={() => ask(false)}>
                Keep
              </Button>
              <Button variant="destructive" onClick={discard}>
                Delete
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <ul className="flex max-h-[190px] flex-col gap-3.5 overflow-y-auto">
              {offered.map((item) => {
                const name = downloadName(item, catalog)
                return (
                  <li key={item.id}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 fade-cut text-sm font-medium" title={name}>
                        {name}
                      </span>
                      <span className="shrink-0 text-[12.5px] text-muted-foreground tabular-nums">
                        {progressText(item)}
                      </span>
                    </div>
                    <DownloadBar percent={downloadPercent(item)} className="mt-2" />
                  </li>
                )
              })}
            </ul>
            <DialogFooter key="offer" className="mx-0 mb-0 border-t-0 bg-transparent p-0">
              <Button
                ref={discardButton}
                variant="ghost"
                className="sm:mr-auto"
                onClick={() => (offeredBytes > askAboveBytes ? ask(true) : discard())}
              >
                {single ? 'Discard' : 'Discard all'}
              </Button>
              <Button variant="outline" onClick={() => setOffered([])}>
                Not now
              </Button>
              <Button ref={resumeButton} onClick={resume}>
                {single ? 'Resume' : 'Resume all'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
