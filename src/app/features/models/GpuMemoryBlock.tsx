import { CountingNumber } from '@app/ui/CountingNumber'
import { cn } from '@app/lib/utils'
import type { Gpu, HardwareReport, ModelInfo } from '@app/core/types'
import { gpuMemory } from './gpuMemory'
import { MemoryLine } from './MemoryLine'
import { formatSize, oneDecimal, wholeGigabytes } from './modelText'

const small = 'text-[12.5px] tabular-nums text-muted-foreground'

/** The model the legend names: of those holding graphics memory, the chat model, else the first one. */
function named(models: readonly ModelInfo[]): { name: string; others: number } | null {
  const holding = models.filter((model) => (model.memory?.vramBytes ?? 0) > 0)
  const first = holding.find((model) => model.kind === 'chat') ?? holding[0]
  return first ? { name: first.name, others: holding.length - 1 } : null
}

/**
 * The graphics card's memory as one line: its name, what is free, and the model and the other programs that hold
 * the rest. Hidden, its space kept, until the numbers are true.
 */
export function GpuMemory({
  hardware,
  models,
  fresh
}: {
  hardware: HardwareReport
  models: readonly ModelInfo[]
  fresh: boolean
}): React.JSX.Element {
  const { gpu } = hardware
  const frame = 'border-b border-border pt-2.5 pb-4'
  if (!gpu) {
    return (
      <div role="group" aria-label="Graphics card" className={frame}>
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-sm font-medium">No graphics card</span>
          <span className={small}>{wholeGigabytes(hardware.ramBytes)} GB RAM</span>
        </div>
        <p className="text-[12.5px] text-muted-foreground">Models run on the CPU</p>
      </div>
    )
  }
  return <WithCard gpu={gpu} models={models} fresh={fresh} className={frame} />
}

function WithCard({
  gpu,
  models,
  fresh,
  className
}: {
  gpu: Gpu
  models: readonly ModelInfo[]
  fresh: boolean
  className: string
}): React.JSX.Element {
  const memory = gpuMemory(gpu, models)
  const hidden = !fresh || models.some((model) => model.state === 'loading')
  const model = named(models)
  const total = `${wholeGigabytes(gpu.totalBytes)} GB`
  const amount = (bytes: number): React.JSX.Element => (
    <>
      <CountingNumber value={bytes} format={oneDecimal} /> GB
    </>
  )
  const label = `Model ${oneDecimal(memory.modelBytes)} GB, other apps ${oneDecimal(memory.otherBytes)} GB, free ${oneDecimal(memory.freeBytes)} GB of ${total}`

  return (
    <div role="group" aria-label="Graphics card" className={className}>
      <div
        title={`${gpu.name}, ${formatSize(gpu.totalBytes)} of video memory`}
        className="flex min-w-0 items-baseline justify-between gap-4"
      >
        <span className="fade-cut text-sm font-medium">{gpu.name}</span>
        <span className={cn('shrink-0', small, hidden && 'invisible')}>
          {amount(memory.freeBytes)} free of {total}
        </span>
      </div>
      <div className={cn('pt-3 pb-2.5', hidden && 'invisible')}>
        <MemoryLine
          totalBytes={memory.totalBytes}
          modelBytes={memory.modelBytes}
          otherBytes={memory.otherBytes}
          label={label}
          still={hidden}
        />
      </div>
      <div className={cn('flex min-w-0 items-center gap-4', small, hidden && 'invisible')}>
        {model && (
          <span className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-brand" />
            <span
              title={`${model.name}${model.others > 0 ? ` + ${model.others}` : ''}`}
              className="max-w-[300px] fade-cut"
            >
              {model.name}
              {model.others > 0 && ` + ${model.others}`}
            </span>
            <span className="shrink-0">{amount(memory.modelBytes)}</span>
          </span>
        )}
        <span className="flex shrink-0 items-center gap-1.5">
          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-subtle" />
          <span>Other apps</span>
          <span>{amount(memory.otherBytes)}</span>
        </span>
      </div>
    </div>
  )
}
