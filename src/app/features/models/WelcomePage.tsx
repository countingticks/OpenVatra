import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@app/ui/button'
import { Ember } from '@app/ui/Ember'
import { PageTitle } from '@app/ui/PageTitle'
import { cn } from '@app/lib/utils'
import { usePlatform } from '@app/platform/usePlatform'
import { DownloadLine } from './DownloadLine'
import { ModelChoice } from './ModelChoice'
import { downloadName } from './downloadName'
import { formatSize } from './modelText'
import { offeredModels } from './offeredModels'
import { shortOfSpace, stoppedReason } from './setupText'
import { useSetup } from './useSetup'
import { useWelcomeDownload } from './useWelcomeDownload'
import { welcomeDownload } from './welcomeDownload'
import { welcomeEmber } from './welcomeEmber'
import { welcomeProgress } from './welcomeProgress'

type BoxState = 'loading' | 'active' | 'checking' | 'paused' | 'stopped' | 'failed' | 'nothing' | 'choice'

const quiet =
  'h-7 rounded-sm px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-focus-fill focus-visible:text-foreground'

/**
 * Shown in the Chat tab while there are no chat models: the new chat page, with a choice of models where the message
 * box will be. While one downloads, the box shows it.
 */
export function WelcomePage({
  onSeeOtherModels,
  finished
}: {
  onSeeOtherModels: () => void
  /** The download that brought the model, while the page is held for Ember's burst: shown by id, also when done. */
  finished?: string
}): React.JSX.Element {
  const { hardware, catalog, downloads, failed, retry } = useSetup()
  const { files } = usePlatform()
  const modelItem =
    (finished ? downloads.find((download) => download.id === finished) : undefined) ??
    welcomeDownload(downloads)
  const engineItem = downloads.find((download) => download.id === 'engine-cuda')
  const progress = modelItem ? welcomeProgress(modelItem, engineItem) : undefined
  const calls = useWelcomeDownload(hardware, modelItem, engineItem)
  const offered = useMemo(() => (catalog ? offeredModels(catalog) : []), [catalog])

  const [chosen, setChosen] = useState<string | null>(null)
  // A cancelled download goes back to the choice with its model chosen, when it is one of those offered.
  const [seen, setSeen] = useState<string | undefined>(undefined)
  if (modelItem?.id !== seen) {
    setSeen(modelItem?.id)
    if (modelItem && offered.some((offeredModel) => offeredModel.entry.id === modelItem.id))
      setChosen(modelItem.id)
  }
  const chosenModel = offered.find((offeredModel) => offeredModel.entry.id === chosen) ?? offered[0]

  const loading = (!hardware || !catalog) && !failed
  let state: BoxState
  if (loading) state = 'loading'
  else if (progress) {
    if (progress.state === 'queued' || progress.state === 'downloading') state = 'active'
    else if (progress.state === 'verifying' || progress.state === 'done') state = 'checking'
    else state = stoppedReason(progress) === null ? 'paused' : 'stopped'
  } else if (failed) state = 'failed'
  else if (offered.length === 0) state = 'nothing'
  else state = 'choice'

  const short =
    state === 'choice' && chosenModel && catalog
      ? shortOfSpace(chosenModel.entry, calls.engineBytes, catalog.diskFreeBytes)
      : 0
  let slow: string | null = null
  if (state === 'choice' && hardware) {
    if (!hardware.gpu) slow = 'No graphics card found, so answers will be slow.'
    else if (offered.every((offeredModel) => offeredModel.entry.fit === 'slower'))
      slow = 'These are big for your graphics card, so answers will be slow.'
  }
  const { refusal } = calls
  const changeFolder = Boolean(files) && (refusal ? refusal.folder : short > 0)

  // Focus: when what the user pressed goes away, it moves on to the button that replaces it.
  const section = useRef<HTMLElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const focusInBox = useRef(false)
  const lastState = useRef(state)
  useEffect(() => {
    const onFocusIn = (event: FocusEvent): void => {
      const { target } = event
      focusInBox.current =
        target instanceof Node && (target === section.current || (box.current?.contains(target) ?? false))
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [])
  useLayoutEffect(() => {
    if (lastState.current === state) return
    lastState.current = state
    const active = document.activeElement
    const lost = active === null || active === document.body
    if (!focusInBox.current || !(lost || active === section.current)) return
    const button = box.current?.querySelector<HTMLElement>('[data-actions] button:not(:disabled)')
    if (button) button.focus()
    else section.current?.focus()
  }, [state])

  // Every change of state fades in, the first paint doesn't.
  const [shownState, setShownState] = useState(state)
  const [fades, setFades] = useState(false)
  if (state !== shownState) {
    setShownState(state)
    setFades(true)
  }

  const ember = loading ? { state: 'loading' as const } : welcomeEmber(progress)
  const content = 'flex min-w-0 flex-1 items-center'

  return (
    <section
      ref={section}
      aria-labelledby="welcome-title"
      tabIndex={-1}
      className="relative flex h-full flex-col overflow-hidden outline-none"
    >
      <div className="h-10 shrink-0" />
      <div className="shrink grow-0 basis-[calc(42%-40px)]" />
      <div className="px-7 pb-4">
        <div className="relative mx-auto w-full max-w-[720px]">
          <div className="absolute inset-x-0 bottom-full mb-[52px]">
            <PageTitle id="welcome-title">Let&apos;s get you a model</PageTitle>
          </div>
          <div className="absolute -top-[45px] left-[18px] z-[6]">
            <Ember {...ember} scale={3} />
          </div>
          <div
            ref={box}
            className="rounded-[18px] border bg-popover p-2 shadow-[0_1px_2px_rgba(24,24,27,0.06)]"
          >
            <div
              key={state}
              className={cn('flex h-11 items-center', fades && 'animate-in duration-150 fade-in-0')}
              {...(state === 'loading'
                ? { role: 'group', 'aria-label': 'Looking at your PC', 'aria-busy': true }
                : {})}
            >
              {state === 'loading' && (
                <>
                  {[0, 1, 2].map((slot) => (
                    <div key={slot} className="mx-0.5 h-11 flex-1 animate-pulse rounded-[10px] bg-muted" />
                  ))}
                </>
              )}
              {(state === 'active' || state === 'checking' || state === 'paused' || state === 'stopped') &&
                progress &&
                modelItem && (
                  <DownloadLine
                    item={progress}
                    name={downloadName(modelItem, catalog)}
                    onPause={calls.pause}
                    onResume={calls.resume}
                    onCancel={calls.cancel}
                  />
                )}
              {state === 'failed' && (
                <>
                  <p className={cn(content, 'truncate px-2.5 text-sm')}>
                    Couldn&apos;t load the suggestions.
                  </p>
                  <div data-actions className="flex shrink-0 items-center pl-1">
                    <Button variant="outline" size="sm" onClick={retry}>
                      Try again
                    </Button>
                  </div>
                </>
              )}
              {state === 'nothing' && (
                <>
                  <p className={cn(content, 'truncate px-2.5 text-sm')}>
                    None of our models will run well on this PC.
                  </p>
                  <div data-actions className="flex shrink-0 items-center pl-1">
                    <Button variant="outline" size="sm" onClick={onSeeOtherModels}>
                      See all models
                    </Button>
                  </div>
                </>
              )}
              {state === 'choice' && chosenModel && (
                <>
                  <ModelChoice
                    offered={offered}
                    chosenId={chosenModel.entry.id}
                    engineBytes={calls.engineBytes}
                    onChoose={(id) => {
                      calls.clearRefusal()
                      setChosen(id)
                    }}
                  />
                  <div data-actions className="flex shrink-0 items-center pl-1">
                    <Button
                      size="sm"
                      aria-label={`Download ${chosenModel.entry.name}`}
                      disabled={short > 0}
                      onClick={() => calls.download(chosenModel.entry.id)}
                    >
                      Download
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
          <div className="mt-2 flex h-7 items-center justify-between gap-3 px-1 text-xs">
            <div className="flex min-w-0 items-center gap-1">
              {refusal ? (
                <p role="alert" className="truncate text-destructive">
                  {refusal.reason}
                </p>
              ) : short > 0 ? (
                <p role="alert" className="truncate text-destructive">
                  Needs about {formatSize(short)} more free space.
                </p>
              ) : slow ? (
                <p className="truncate text-muted-foreground">{slow}</p>
              ) : null}
              {changeFolder && (
                <Button variant="ghost" size="sm" className={quiet} onClick={calls.changeFolder}>
                  Change folder…
                </Button>
              )}
            </div>
            {state !== 'loading' && state !== 'nothing' && (
              <Button variant="ghost" size="sm" className={cn(quiet, 'shrink-0')} onClick={onSeeOtherModels}>
                See other models
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
