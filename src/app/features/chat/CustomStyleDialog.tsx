import { useId, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import type { ChatOptions, ChatSampling } from '@app/core/generated'
import { useModels } from '@app/features/models'
import { Button } from '@app/ui/button'
import { CountingNumber } from '@app/ui/CountingNumber'
import { Dialog, DialogClose, DialogContent, DialogTitle } from '@app/ui/dialog'
import { Hint } from '@app/ui/Hint'
import { Label } from '@app/ui/label'
import { Slider } from '@app/ui/slider'
import { cn } from '@app/lib/utils'
import { answerSampling, samplingRanges } from './chatOptions'
import { useChatOptions } from './useChatOptions'

type SliderKey = 'temperature' | 'topP' | 'minP' | 'topK' | 'repeatPenalty'

const sliders: readonly { key: SliderKey; name: string; step: number; start: number }[] = [
  { key: 'temperature', name: 'Temperature', step: 0.05, start: 0.8 },
  { key: 'topP', name: 'Top P', step: 0.01, start: 0.95 },
  { key: 'minP', name: 'Min P', step: 0.01, start: 0.05 },
  { key: 'topK', name: 'Top K', step: 1, start: 40 },
  { key: 'repeatPenalty', name: 'Repeat penalty', step: 0.05, start: 1 }
]

// Longest answer moves in doublings, since a step that suits 256 tokens is far too small at 32,768. The stop after
// the last one is no limit.
const tokenStops = [256, 512, 1024, 2048, 4096, 8192, 16384, 32768] as const

/** Where a limit stands on the slider; one saved between two stops stands at the nearest. */
function stopOf(tokens: number | null): number {
  if (tokens === null) return tokenStops.length
  const distances = tokenStops.map((stop) => Math.abs(Math.log2(stop / tokens)))
  return distances.indexOf(Math.min(...distances))
}

const round2 = (value: number): number => Math.round(value * 100) / 100

/** A slider standing at its start is not set, however it got there. */
const orDefault = (value: number | null, start: number): number | null => (value === start ? null : value)

/** Whether the Seed field takes this text: empty, or a whole number in range. */
function isSeed(text: string): boolean {
  return text === '' || (/^\d+$/.test(text) && Number(text) <= samplingRanges.seed.max)
}

/** A row's Reset, in its own column beside the values: always there, and faint while there is nothing to reset. */
function ResetButton({
  name,
  disabled,
  className,
  onClick
}: {
  name: string
  disabled: boolean
  className: string
  onClick(): void
}): React.JSX.Element {
  return (
    <Hint label="Reset">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`Reset ${name}`}
        disabled={disabled}
        className={cn('absolute -right-2 duration-200 ease-out disabled:opacity-40', className)}
        onClick={onClick}
      >
        <RotateCcw aria-hidden />
      </Button>
    </Hint>
  )
}

/** One setting: its name, its value (muted while it is the default), its slider and its Reset. */
function SliderRow({
  name,
  set,
  start,
  unset,
  format,
  onReset,
  onMove,
  apart = false,
  ...slider
}: {
  name: string
  set: number | null
  /** The default: what the number reads while not set, and where it counts from. */
  start: number
  /** What it reads while not set, when the default is not a number. */
  unset?: string
  format(value: number): string
  onReset(): void
  onMove(value: number): void
  /** Under a line, as the first of another group. */
  apart?: boolean
  min: number
  max: number
  step: number
  value: number
}): React.JSX.Element {
  const row = useRef<HTMLDivElement>(null)
  const isSet = set !== null
  return (
    <div ref={row} className={cn('relative pr-5', apart && 'mt-1 border-t border-border pt-3')}>
      <div className="flex h-6 items-center justify-between text-[13px] font-medium">
        <span>{name}</span>
        <span
          className={cn(
            'tabular-nums transition-colors duration-200 ease-out',
            !isSet && 'text-muted-foreground'
          )}
        >
          {!isSet && unset !== undefined ? (
            unset
          ) : (
            <CountingNumber value={set ?? start} from={start} format={format} />
          )}
        </span>
      </div>
      <Slider
        {...slider}
        label={name}
        valueText={isSet ? format(set) : (unset ?? `${format(start)}, default`)}
        quiet={!isSet}
        onValueChange={onMove}
      />
      <ResetButton
        name={name}
        disabled={!isSet}
        className={apart ? 'top-3' : 'top-0'}
        onClick={() => {
          onReset()
          // The button is about to be disabled, which would drop the keyboard's place in the dialog.
          row.current?.querySelector('input')?.focus()
        }}
      />
    </div>
  )
}

function Form({
  chatId,
  model,
  onClose
}: {
  chatId: string | undefined
  model: string | null
  onClose(): void
}): React.JSX.Element {
  const { options, set } = useChatOptions(chatId, model)
  const entry = useModels().find((candidate) => candidate.id === model)
  const stored = options.sampling
  // Derived on render, so a model list that arrives after the dialog opened moves the grey numbers.
  const modelSampling = answerSampling(entry, options)
  const starts = Object.fromEntries(
    sliders.map(({ key, start }) => {
      const own = modelSampling[key]
      return [key, typeof own === 'number' ? own : start]
    })
  ) as Record<SliderKey, number>
  // What the chat set or the user moved; a value equal to its start reads as unset (see `values`).
  const [moved, setMoved] = useState(
    () =>
      Object.fromEntries(sliders.map(({ key }) => [key, stored?.[key] ?? null])) as Record<
        SliderKey,
        number | null
      >
  )
  const values = Object.fromEntries(
    sliders.map(({ key }) => [key, orDefault(moved[key], starts[key])])
  ) as Record<SliderKey, number | null>
  const [maxTokens, setMaxTokens] = useState(stored?.maxTokens ?? null)
  const [seed, setSeed] = useState(stored?.seed == null ? '' : String(stored.seed))
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const seedId = useId()
  const seedBox = useRef<HTMLInputElement>(null)
  const nothingSet =
    maxTokens === null && seed === '' && Object.values(values).every((value) => value === null)

  function save(): void {
    const sampling: ChatSampling = {}
    for (const { key } of sliders) {
      const value = values[key]
      if (value !== null) sampling[key] = round2(value)
    }
    if (maxTokens !== null) sampling.maxTokens = maxTokens
    if (seed !== '') sampling.seed = Number(seed)

    const next: ChatOptions = { ...options, preset: 'custom' }
    if (Object.keys(sampling).length > 0) next.sampling = sampling
    else delete next.sampling

    setFailed(false)
    setSaving(true)
    set(next).then(
      () => onClose(),
      () => {
        setFailed(true)
        setSaving(false)
      }
    )
  }

  function resetAll(): void {
    setMoved({ temperature: null, topP: null, minP: null, topK: null, repeatPenalty: null })
    setMaxTokens(null)
    setSeed('')
  }

  return (
    <>
      <DialogTitle className="flex h-7 items-center font-semibold">Custom style</DialogTitle>
      <div className="mt-3 flex flex-col gap-2">
        {sliders.map(({ key, name, step }) => {
          const start = starts[key]
          const value = values[key]
          const { min, max } = samplingRanges[key]
          return (
            <SliderRow
              key={key}
              name={name}
              set={value}
              start={start}
              format={(shown) => shown.toFixed(step < 1 ? 2 : 0)}
              onReset={() => setMoved({ ...moved, [key]: null })}
              onMove={(next) => setMoved({ ...moved, [key]: round2(next) })}
              min={min}
              max={max}
              step={step}
              value={value ?? start}
            />
          )
        })}
        <SliderRow
          name="Longest answer"
          apart
          set={maxTokens}
          start={samplingRanges.maxTokens.max}
          unset="No limit"
          format={(shown) => `${Math.round(shown).toLocaleString('en-US')} tokens`}
          onReset={() => setMaxTokens(null)}
          onMove={(stop) => setMaxTokens(tokenStops[stop] ?? null)}
          min={0}
          max={tokenStops.length}
          step={1}
          value={stopOf(maxTokens)}
        />
        <div className="relative mt-1 flex h-8 items-center justify-between pr-5">
          <Label htmlFor={seedId} className="text-[13px]">
            Seed
          </Label>
          <input
            ref={seedBox}
            id={seedId}
            type="text"
            inputMode="numeric"
            placeholder="Random"
            value={seed}
            onChange={(event) => {
              const text = event.target.value.trim()
              if (isSeed(text)) setSeed(text)
            }}
            // As wide as its number, up to the longest seed. No focus ring: the owner wants only the caret here.
            className="h-8 max-w-[104px] min-w-[74px] rounded-md border border-input bg-transparent px-2.5 text-right text-[13px] font-medium tabular-nums outline-none field-sizing-content placeholder:text-muted-foreground"
          />
          <ResetButton
            name="Seed"
            disabled={seed === ''}
            className="top-1"
            onClick={() => {
              setSeed('')
              seedBox.current?.focus()
            }}
          />
        </div>
      </div>
      <div className="mt-6 flex items-center gap-2">
        {/* Focusable while disabled, so the keyboard keeps its place after it did its work. */}
        <Button
          variant="ghost"
          focusableWhenDisabled
          disabled={nothingSet}
          className="mr-auto -ml-[11px] text-muted-foreground data-disabled:pointer-events-none data-disabled:opacity-50"
          onClick={resetAll}
        >
          Reset all
        </Button>
        {failed && (
          <p role="alert" className="text-xs text-destructive">
            {"Couldn't save. Try again."}
          </p>
        )}
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button disabled={saving} onClick={save}>
          Save
        </Button>
      </div>
    </>
  )
}

/** The form starts from the stored sampling, so it starts over if that arrives after the dialog opened. */
function Keyed(props: {
  chatId: string | undefined
  model: string | null
  onClose(): void
}): React.JSX.Element {
  const { options } = useChatOptions(props.chatId, props.model)
  return <Form key={`${props.chatId ?? ''}:${JSON.stringify(options.sampling ?? null)}`} {...props} />
}

/**
 * A chat's own sampling. The form mounts with the dialog, so it starts from what the chat stores each time it opens,
 * and nothing is saved before Save.
 */
export function CustomStyleDialog({
  chatId,
  model,
  open,
  onOpenChange
}: {
  chatId: string | undefined
  /** The chat's model: its defaults are the numbers an unset slider shows. */
  model: string | null
  open: boolean
  onOpenChange(open: boolean): void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100%-2rem)] gap-0 overflow-y-auto rounded-[14px] px-6 pt-4 pb-6 shadow-2xl ring-border sm:max-w-[440px] *:data-[slot=dialog-close]:top-4 *:data-[slot=dialog-close]:right-3.5">
        <Keyed chatId={chatId} model={model} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
