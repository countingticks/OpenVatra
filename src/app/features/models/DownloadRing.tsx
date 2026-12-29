import { useId } from 'react'
import { selectConnection } from '@app/core/connectionSlice'
import { useListDownloadsQuery } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { settingsOpened } from '@app/store/uiSlice'
import { Hint } from '@app/ui/Hint'
import { iconButton } from '@app/ui/iconButton'
import { useDownloadEnds } from './useDownloadEnds'
import { isRunning } from './useDownloadsRunning'

const radius = 7.5
const circumference = 2 * Math.PI * radius

/** The title bar's sign that something downloads: the share of it all, and a click to where it is listed. */
export function DownloadRing(): React.JSX.Element | null {
  const dispatch = useAppDispatch()
  const connection = useAppSelector(selectConnection)
  const { data } = useListDownloadsQuery(undefined, { skip: connection === null })
  const shareId = useId()
  // Here, as the ring is the one that is always there and reads the queue.
  useDownloadEnds(data?.items, connection !== null)

  const running = connection === null ? [] : (data?.items.filter(isRunning) ?? [])
  if (running.length === 0) return null
  const bytes = running.reduce((sum, item) => sum + item.bytes, 0)
  const total = running.reduce((sum, item) => sum + item.total, 0)
  const percent = total > 0 ? Math.floor((bytes * 100) / total) : 0

  return (
    <Hint label="Downloads" side="bottom">
      <button
        type="button"
        aria-label={`Downloads, ${running.length} running`}
        aria-describedby={shareId}
        onClick={() => dispatch(settingsOpened({ section: 'models' }))}
        className={cn(
          iconButton,
          'flex h-8 w-auto min-w-8 items-center justify-center gap-1 px-[7px] text-xs tabular-nums'
        )}
      >
        <svg aria-hidden viewBox="0 0 18 18" className="size-[18px] fill-none">
          <circle cx="9" cy="9" r={radius} strokeWidth="1.75" className="stroke-border-strong" />
          <circle
            cx="9"
            cy="9"
            r={radius}
            transform="rotate(-90 9 9)"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeDasharray={`${(percent / 100) * circumference} ${circumference}`}
            className="transition-[stroke-dasharray] duration-250 ease-linear"
          />
          {/* The arrow tells it from the context ring. */}
          <path
            d="M9 5.75v6M6.6 9.5 9 11.9l2.4-2.4"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {running.length > 1 && <span aria-hidden>{running.length}</span>}
        <span id={shareId} className="sr-only">
          {percent}%
        </span>
      </button>
    </Hint>
  )
}
