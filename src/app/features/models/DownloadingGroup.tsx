import { useState } from 'react'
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
import type { DownloadItem } from '@app/core/types'
import type { CatalogView } from './catalogView'

const shown = new Set<DownloadItem['state']>(['queued', 'downloading', 'verifying', 'paused', 'error'])

/** A catalog name, `repo · quant` for a Hugging Face id (`hf:<repo>:<quant>`), else what the queue calls it. */
function displayName(item: DownloadItem, catalog: CatalogView | null): string {
  const entry = catalog?.entries.find((candidate) => candidate.id === item.id)
  if (entry) return entry.name
  if (item.id.startsWith('hf:')) {
    const last = item.id.lastIndexOf(':')
    const repo = item.id.slice(3, last)
    const quant = item.id.slice(last + 1)
    if (last > 2 && repo && quant) return `${repo} · ${quant}`
  }
  return item.name || item.id
}

function DownloadRow({ item, name }: { item: DownloadItem; name: string }): React.JSX.Element {
  const [problem, setProblem] = useState<string | null>(null)
  const [pause] = usePauseDownloadMutation()
  const [resume] = useResumeDownloadMutation()
  const [cancel] = useCancelDownloadMutation()
  const act = (action: () => Promise<unknown>): void => {
    setProblem(null)
    action().catch((error: unknown) => setProblem(failureReason(error)))
  }
  const { state } = item
  const failed = state === 'error'

  return (
    <li className="flex items-center justify-between gap-5 border-b border-border py-2.5 last:border-b-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium" title={name}>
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
            className={cn('truncate text-[12.5px]', failed ? 'text-destructive' : 'text-muted-foreground')}
          >
            {state === 'verifying' ? <span className="sweep">{downloadText(item)}</span> : downloadText(item)}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center">
        {(state === 'downloading' || state === 'queued') && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Pause ${name}`}
            onClick={() => act(() => pause({ id: item.id }).unwrap())}
          >
            Pause
          </Button>
        )}
        {(state === 'paused' || failed) && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Resume ${name}`}
            onClick={() => act(() => resume({ id: item.id }).unwrap())}
          >
            {failed ? 'Try again' : 'Resume'}
          </Button>
        )}
        {state !== 'verifying' && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Cancel ${name}`}
            onClick={() => act(() => cancel({ id: item.id }).unwrap())}
          >
            Cancel
          </Button>
        )}
      </div>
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
          <DownloadRow key={item.id} item={item} name={displayName(item, catalog)} />
        ))}
      </ul>
    </SettingGroup>
  )
}
