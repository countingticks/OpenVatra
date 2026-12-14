import { cn } from '@app/lib/utils'

const segment = 'min-w-0 rounded-[2px]'
const moving = 'transition-[flex-grow,background-color] duration-200 ease-out'

/** A 4px bar of memory: the model, other programs, free. The three always exist; a segment of nothing has no width. */
export function MemoryLine({
  totalBytes,
  modelBytes,
  otherBytes = 0,
  tooBig = false,
  label,
  still = false
}: {
  totalBytes: number
  modelBytes: number
  otherBytes?: number
  /** The whole line in the destructive colour. */
  tooBig?: boolean
  /** The bar's accessible name; without one it is hidden from assistive technology. */
  label?: string
  /** Jumps to new widths instead of moving. */
  still?: boolean
}): React.JSX.Element {
  const grow = (bytes: number): React.CSSProperties => ({ flexGrow: Math.max(0, bytes), flexBasis: 0 })
  const free = Math.max(0, totalBytes - modelBytes - otherBytes)
  const parts = tooBig
    ? [
        { colour: 'bg-destructive', bytes: Math.max(1, totalBytes) },
        { colour: 'bg-subtle', bytes: 0 },
        { colour: 'bg-border-strong', bytes: 0 }
      ]
    : [
        { colour: 'bg-brand', bytes: modelBytes },
        { colour: 'bg-subtle', bytes: otherBytes },
        { colour: 'bg-border-strong', bytes: free }
      ]
  return (
    <div
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className="flex h-1 gap-0.5"
    >
      {parts.map(({ colour, bytes }, index) => (
        <div
          // By place, so a segment that changes colour moves instead of being replaced.
          key={index}
          data-slide={still ? undefined : ''}
          className={cn(segment, colour, !still && moving)}
          style={grow(bytes)}
        />
      ))}
    </div>
  )
}
