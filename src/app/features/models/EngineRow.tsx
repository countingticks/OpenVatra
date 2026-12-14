import { useId, useState } from 'react'
import { Button } from '@app/ui/button'
import { Dropdown, type DropdownOption } from '@app/ui/Dropdown'
import { SettingRow, type RowMessage } from '@app/ui/SettingRow'
import {
  useCancelDownloadMutation,
  useResumeDownloadMutation,
  useStartDownloadMutation
} from '@app/core/generated'
import type { Gpu } from '@app/core/types'
import { failureReason, formatSize } from './modelText'
import { useCudaEngine } from './useCudaEngine'
import { useEngineSettings } from './useEngineSettings'

type Engine = 'faster' | 'compatible'

const plain = 'text-[13px] text-muted-foreground'

/** Faster is CUDA, Compatible is Vulkan; an engine of the user's own, or a card that isn't NVIDIA, has no choice. */
export function EngineRow({ gpu }: { gpu: Gpu }): React.JSX.Element {
  const { status, custom, item, progress, fallback, bytes, inUse } = useCudaEngine()
  const { value: engine, update } = useEngineSettings()
  const [startDownload] = useStartDownloadMutation()
  const [cancelDownload] = useCancelDownloadMutation()
  const [resumeDownload] = useResumeDownloadMutation()
  const labelId = useId()
  const [problem, setProblem] = useState<string>()

  if (custom || gpu.vendor !== 'nvidia') {
    return (
      <SettingRow label="Engine" labelId={labelId}>
        <span className={plain}>{custom ? 'Your own llama-server.exe' : 'Vulkan'}</span>
      </SettingRow>
    )
  }

  const running = item?.state === 'queued' || item?.state === 'downloading' || item?.state === 'verifying'
  const paused = item?.state === 'paused'
  const failed = item?.state === 'error'
  const updating = status === 'updating'
  const build = engine.build
  const value: Engine =
    (build === 'auto' || build === 'cuda') && (status === 'ready' || status === 'updating' || running)
      ? 'faster'
      : 'compatible'

  const run = (work: () => Promise<unknown>): void => {
    setProblem(undefined)
    work().catch((error: unknown) => setProblem(failureReason(error)))
  }

  const choose = (next: Engine): void => {
    run(async () => {
      if (next === 'compatible') {
        await update({ build: 'bundled' })
        if (running && item) await cancelDownload({ id: item.id }).unwrap()
        return
      }
      if (status !== 'ready' && !running) {
        if (item) await resumeDownload({ id: item.id }).unwrap()
        else await startDownload({ startDownload: { engine: 'cuda' } }).unwrap()
      }
      await update({ build: 'auto' })
    })
  }

  const needsDownload = (status === 'none' || status === 'stale') && !inUse && bytes > 0
  const options: DropdownOption<Engine>[] = [
    { value: 'faster', label: 'Faster', note: needsDownload ? `CUDA, ${formatSize(bytes)}` : 'CUDA' },
    { value: 'compatible', label: 'Compatible', note: 'Vulkan' }
  ]

  // The place of the hint, first match wins.
  let message: RowMessage | undefined
  let hint: string | undefined
  if (problem) message = { text: problem, role: 'alert', tone: 'destructive' }
  else if (failed && item)
    message = { text: item.error ?? 'The download failed.', role: 'alert', tone: 'destructive' }
  else if (fallback) message = { text: fallback, role: 'status', tone: 'warning' }
  else if (running) hint = `${updating ? 'Updating' : 'Downloading'} the faster engine · ${progress}%`
  else if (paused) hint = `The faster engine is paused · ${progress}%`

  const resume = (label: string): React.JSX.Element | null =>
    item ? (
      <Button
        variant="ghost"
        size="sm"
        aria-label="Resume the faster engine"
        onClick={() => run(() => resumeDownload({ id: item.id }).unwrap())}
      >
        {label}
      </Button>
    ) : null
  const cancel = item && (
    <Button
      variant="ghost"
      size="sm"
      aria-label="Cancel the faster engine"
      onClick={() => run(() => cancelDownload({ id: item.id }).unwrap())}
    >
      Cancel
    </Button>
  )

  return (
    <SettingRow label="Engine" labelId={labelId} hint={hint} message={message}>
      <div className="flex items-center gap-1">
        {running && !updating && cancel}
        {paused && resume('Resume')}
        {paused && !updating && cancel}
        {failed && resume('Try again')}
        <Dropdown labelledBy={labelId} value={value} options={options} onChange={choose} />
      </div>
    </SettingRow>
  )
}
