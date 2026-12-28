import { Hint } from '@app/ui/Hint'
import { Popover, PopoverContent, PopoverTrigger } from '@app/ui/popover'
import { contextView, type ContextRow } from './contextRows'
import { cn } from '@app/lib/utils'
import type { ContextUse } from '@app/core/generated'
import type { LiveAnswer } from '@app/features/runs'

/** The same in both themes, where they stay apart; related rows have close colours. Kept and Free are drawn with the theme's own tokens. */
const swatch: Record<Exclude<ContextRow['key'], 'kept' | 'free'>, string> = {
  system: '#4F83C4',
  instructions: '#93B8E4',
  summary: '#94705F',
  messages: '#B8402A',
  thinking: '#E08F7C',
  files: '#F0B64A',
  images: '#5FA38C',
  search: '#EE8A1E',
  passages: '#9A86CF'
}

/** Kept for the answer is neither used nor free: hatched. */
const hatched = 'bg-[repeating-linear-gradient(135deg,var(--border-strong)_0_2px,transparent_2px_4px)]'

function Swatch({ row, className }: { row: ContextRow; className: string }): React.JSX.Element {
  if (row.key === 'free')
    return <span aria-hidden className={cn(className, 'bg-accent ring-1 ring-border-strong')} />
  if (row.key === 'kept')
    return <span aria-hidden className={cn(className, hatched, 'inset-ring inset-ring-border-strong')} />
  return <span aria-hidden className={className} style={{ background: swatch[row.key] }} />
}

/**
 * A 14 px ring: the share of the context in use, on a track that still shows on the button's hover. Grey in the light
 * theme, whose brand colour is too close to the red of a nearly full one.
 */
function Gauge({ share, nearlyFull }: { share: number; nearlyFull: boolean }): React.JSX.Element {
  const radius = 5.5
  const circumference = 2 * Math.PI * radius
  return (
    <svg aria-hidden viewBox="0 0 14 14" className="size-3.5 -rotate-90">
      <circle cx="7" cy="7" r={radius} fill="none" strokeWidth="2" className="stroke-border-strong" />
      <circle
        cx="7"
        cy="7"
        r={radius}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={`${share * circumference} ${circumference}`}
        className={nearlyFull ? 'stroke-destructive' : 'stroke-muted-foreground dark:stroke-brand'}
      />
    </svg>
  )
}

/** 9 for 9%: whole percents, at least 1 once anything is used, and 100 only when the context is full. */
function percentUsed(used: number, size: number): number {
  if (used <= 0) return 0
  return Math.min(100, Math.max(1, Math.floor((used / size) * 100)))
}

/** A number of tokens, with "≈" before an estimate; a screen reader reads "about" for the sign. */
function Tokens({ n, estimated }: { n: number; estimated: boolean }): React.JSX.Element {
  return (
    <>
      {estimated && (
        <>
          <span aria-hidden>≈</span>
          <span className="sr-only">about </span>
        </>
      )}
      {n.toLocaleString('en-US')}
    </>
  )
}

/** The context button, a ring that fills, and its popover; nothing while the size is 0 (a new chat, a removed model). */
export function ContextPopover({
  context,
  live
}: {
  context: ContextUse | null
  live?: LiveAnswer
}): React.JSX.Element | null {
  if (context === null || context.size === 0) return null
  const { size, summariseAt } = context
  const { used, estimated, nearlyFull, rows } = contextView(context, live)
  const about = estimated ? 'about ' : ''

  return (
    <Popover>
      <Hint label={`Context usage: ${about}${percentUsed(used, size)}%${nearlyFull ? ', nearly full' : ''}`}>
        <PopoverTrigger
          aria-label={`Context: ${about}${used.toLocaleString('en-US')} of ${size.toLocaleString('en-US')} tokens used. Show details`}
          aria-haspopup="dialog"
          className="grid size-7 place-items-center rounded-sm hover:bg-accent focus-visible:bg-focus-fill focus-visible:outline-hidden data-popup-open:bg-accent focus-visible:data-popup-open:bg-focus-fill"
        >
          <Gauge share={Math.min(used / size, 1)} nearlyFull={nearlyFull} />
        </PopoverTrigger>
      </Hint>
      <PopoverContent side="top" align="end" aria-label="Context usage" className="w-[300px]">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-[13px] font-medium">Context</h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            <Tokens n={used} estimated={estimated} /> of {size.toLocaleString('en-US')} tokens
          </span>
        </div>
        <div aria-hidden className="flex h-1 gap-0.5">
          {rows
            .filter((row) => row.tokens > 0)
            .map((row) => (
              <span
                key={row.key}
                className={cn(
                  'min-w-0 rounded-[2px]',
                  row.key === 'free' && 'bg-border-strong',
                  row.key === 'kept' && hatched
                )}
                style={{
                  flexGrow: row.tokens,
                  flexBasis: 0,
                  ...(row.key === 'free' || row.key === 'kept' ? {} : { background: swatch[row.key] })
                }}
              />
            ))}
        </div>
        <ul className="flex flex-col gap-1.5 text-xs">
          {rows.map((row) => (
            <li key={row.key} className="flex items-center gap-2">
              <Swatch row={row} className="size-[9px] shrink-0 rounded-[3px]" />
              <span className="flex-1">{row.label}</span>
              <span className="text-muted-foreground tabular-nums">
                <Tokens n={row.tokens} estimated={row.estimated} />
              </span>
            </li>
          ))}
        </ul>
        {!!summariseAt && (
          <p className="border-t pt-2 text-xs text-muted-foreground">
            Summarising starts at {summariseAt.toLocaleString('en-US')} tokens
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
