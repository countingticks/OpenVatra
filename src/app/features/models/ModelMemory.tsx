import { useGetHardwareQuery } from '@app/core/generated'
import type { Choice } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { CountingNumber } from '@app/ui/CountingNumber'
import { MemoryLine } from './MemoryLine'
import { modelMemory, type ModelMemoryView } from './memoryText'
import { oneDecimal } from './modelText'

const cantEstimate = "Can't be estimated"

/**
 * One line of what a model's options cost in memory: the amount against the card (or RAM), the speed, and a bar. It
 * keeps its height while the next answer is on its way, so the rows below do not move.
 */
export function ModelMemory({
  choice,
  problem
}: {
  /** The newest answer, kept while the next one is on its way. */
  choice: Choice | undefined
  /** Why the last request failed; wins over `choice`. */
  problem: string | undefined
}): React.JSX.Element {
  const { data: hardware } = useGetHardwareQuery()
  const gpuTotal = hardware?.gpu?.totalBytes ?? null
  const view: ModelMemoryView | undefined =
    hardware && choice && !problem ? modelMemory(choice, gpuTotal, hardware.ramBytes) : undefined
  const failed = problem !== undefined
  const said = failed ? cantEstimate : view ? view.said + view.speed : ''

  return (
    <div className="border-b border-border pt-2.5 pb-4">
      <div className="flex min-h-5 items-baseline justify-between gap-4">
        <span aria-hidden className="text-sm font-medium">
          Memory
        </span>
        <span
          aria-hidden
          title={failed ? problem : view?.tooBig ? view.said : undefined}
          className={cn(
            'text-[12.5px] tabular-nums',
            view?.tooBig ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {failed && cantEstimate}
          {view &&
            view.parts.map((part, index) =>
              typeof part === 'number' ? (
                <CountingNumber key={index} value={part} format={oneDecimal} />
              ) : (
                <span key={index}>{part}</span>
              )
            )}
          {view?.speed}
        </span>
      </div>
      {gpuTotal !== null && gpuTotal > 0 && (
        <div className="pt-3 pb-2.5">
          <MemoryLine totalBytes={gpuTotal} modelBytes={view?.lineBytes ?? 0} tooBig={view?.tooBig} />
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </div>
  )
}
