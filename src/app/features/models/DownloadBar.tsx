import { cn } from '@app/lib/utils'

/** A 3px download bar: `foreground` on `border-strong`. The width moves linearly, 250ms. */
export function DownloadBar({
  percent,
  className
}: {
  percent: number
  className?: string
}): React.JSX.Element {
  return (
    <div
      role="progressbar"
      aria-label="Download progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn('h-[3px] overflow-hidden rounded-full bg-border-strong', className)}
    >
      <div
        className="h-full rounded-full bg-foreground transition-[width] duration-250 ease-linear"
        style={{ width: `${percent}%` }}
      />
    </div>
  )
}
