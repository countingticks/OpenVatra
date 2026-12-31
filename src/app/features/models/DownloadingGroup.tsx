import { useRef, useState } from 'react'
import { Button } from '@app/ui/button'
import { SettingGroup } from '@app/ui/SettingGroup'
import { DownloadBar } from './DownloadBar'
import { downloadPercent, downloadText } from './hfText'
import { cn } from '@app/lib/utils'
import {
  useCancelDownloadMutation,
  usePauseDownloadMutation,
  useResumeDownloadMutation
} from '@app/core/generated'
import { failureReason } from './modelText'
import { useSetup } from './useSetup'
import { useCancelQuestion } from './useCancelQuestion'
import { CancelRowQuestion } from './CancelRowQuestion'
import { downloadName } from './downloadName'
import type { DownloadItem } from '@app/core/types'

const shown = new Set<DownloadItem['state']>(['queued', 'downloading', 'verifying', 'paused', 'error'])

function DownloadRow({ item, name }: { item: DownloadItem; name: string }): React.JSX.Element {
  const [problem, setProblem] = useState<string | null>(null)
  const [pause] = usePauseDownloadMutation()
  const [resume] = useResumeDownloadMutation()
  const [cancel] = useCancelDownloadMutation()
  const act = (action: () => Promise<unknown>): void => {
    setProblem(null)
    action().catch((error: unknown) => setProblem(failureReason(error)))
  }
  const cancelButton = useRef<HTMLButtonElement>(null)
  const question = useCancelQuestion(item, () => act(() => cancel({ id: item.id }).unwrap()))
  const { state } = item
  const failed = state === 'error'

  return (
    <li className="border-b border-border py-2.5 last:border-b-0">
      <div className="flex items-center justify-between gap-5">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="fade-cut text-sm font-medium" title={name}>
            {name}
          </span>
          {(state === 'downloading' || state === 'paused') && (
            <DownloadBar percent={downloadPercent(item)} className="my-1.5" />
          )}
          {problem ? (
            <p
              // Keyed by its text, so a new answer fades in again.
              key={problem}
              role="alert"
              className="animate-in text-[12.5px] text-destructive duration-150 fade-in-0"
            >
              {problem}
            </p>
          ) : (
            <p
              role="status"
              className={cn(
                'fade-cut text-[12.5px]',
                failed ? 'text-destructive select-text' : 'text-muted-foreground'
              )}
              // Not while it runs: a tooltip would change every second.
              title={failed ? downloadText(item) : undefined}
            >
              {state === 'verifying' ? (
                <span className="sweep">{downloadText(item)}</span>
              ) : (
                downloadText(item)
              )}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center">
          {(state === 'downloading' || state === 'queued') && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Pause ${name}`}
              onClick={() => {
                question.keep()
                act(() => pause({ id: item.id }).unwrap())
              }}
            >
              Pause
            </Button>
          )}
          {(state === 'paused' || failed) && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Resume ${name}`}
              onClick={() => {
                question.keep()
                act(() => resume({ id: item.id }).unwrap())
              }}
            >
              {failed ? 'Try again' : 'Resume'}
            </Button>
          )}
          {state !== 'verifying' && (
            <Button
              ref={cancelButton}
              variant="ghost"
              size="sm"
              aria-label={`Cancel ${name}`}
              onClick={question.press}
            >
              Cancel
            </Button>
          )}
        </div>
      </div>
      {question.bytes !== null && (
        <div className="mt-2.5">
          <CancelRowQuestion question={question} cancelButton={cancelButton} />
        </div>
      )}
    </li>
  )
}

/** Every download in progress except the engine's, with its controls; nothing while there is none. */
export function DownloadingGroup(): React.JSX.Element | null {
  const { downloads, catalog } = useSetup()
  const items = downloads.filter((item) => shown.has(item.state) && item.id !== 'engine-cuda')
  if (items.length === 0) return null

  return (
    <SettingGroup title="Downloading">
      <ul>
        {items.map((item) => (
          <DownloadRow key={item.id} item={item} name={downloadName(item, catalog)} />
        ))}
      </ul>
    </SettingGroup>
  )
}
