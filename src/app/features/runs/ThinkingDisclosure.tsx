import { ChevronRight } from 'lucide-react'
import { useId, useState } from 'react'
import { cn } from '@app/lib/utils'
import { ReasoningText } from './ReasoningText'

/** An answer's reasoning behind a button, collapsed until asked for. */
export function ThinkingDisclosure({
  label,
  reasoning,
  live = false
}: {
  label: string
  reasoning: string
  /** The model is thinking now: light sweeps over the label. */
  live?: boolean
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="mb-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((was) => !was)}
        className="inline-flex items-center gap-1 rounded-md text-sm text-muted-foreground hover:text-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden"
      >
        <ChevronRight aria-hidden className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        <span className={cn(live && 'sweep')}>{label}</span>
      </button>
      {open && (
        <div
          id={id}
          className="mt-2 border-l-2 pl-3 text-sm leading-relaxed whitespace-pre-wrap text-muted-foreground select-text"
        >
          <ReasoningText text={reasoning} live={live} />
        </div>
      )}
    </div>
  )
}
