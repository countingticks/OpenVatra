import { useId, useState } from 'react'
import type { ChatOptions, ChatSampling } from '@app/core/generated'
import { Button } from '@app/ui/button'
import { CountingNumber } from '@app/ui/CountingNumber'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTitle } from '@app/ui/dialog'
import { Label } from '@app/ui/label'
import { Slider } from '@app/ui/slider'
import { cn } from '@app/lib/utils'
import { samplingRanges } from './chatOptions'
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

/** One setting: its name and value, "Reset" while it is set, and its slider. */
function SliderRow({
  name,
  unset,
  set,
  from,
  format,
  onReset,
  onMove,
  ...slider
}: {
  name: string
  /** What it reads while not set. */
  unset: string
  set: number | null
  /** The value its number counts from when it gets set. */
  from: number
  format(value: number): string
  onReset(): void
  onMove(value: number): void
  min: number
  max: number
  step: number
  value: number
}): React.JSX.Element {
  const isSet = set !== null
  return (
    <div className="flex flex-col gap-1">
      {/* As tall as the Reset button, so setting a value doesn't move the rows below. */}
      <div className="flex h-6 items-center justify-between gap-2 text-[13px]">
        <span>{name}</span>
        <span className="flex items-center text-muted-foreground">
          {/* A new key when the value is set or unset, so the text fades in then and not on every step of a drag. */}
          <span key={String(isSet)} className="tabular-nums duration-200 animate-in fade-in-0">
            {isSet ? <CountingNumber value={set} from={from} format={format} /> : unset}
          </span>
          {/* Always mounted so it can fold open and shut, as a model's options do. */}
          <span
            aria-hidden={!isSet}
            inert={!isSet}
            className={cn(
              'grid transition-[grid-template-columns,opacity] duration-200 ease-out',
              isSet ? 'grid-cols-[1fr] opacity-100' : 'grid-cols-[0fr] opacity-0'
            )}
          >
            {/* relative: the label for screen readers is positioned, and would escape the clip and add a scrollbar. */}
            <span className="relative min-w-0 overflow-hidden">
              <Button variant="ghost" size="xs" className="ml-2 focus-visible:ring-inset" onClick={onReset}>
                <span className="sr-only">Reset {name}</span>
                <span aria-hidden>Reset</span>
              </Button>
            </span>
          </span>
        </span>
      </div>
      <Slider
        {...slider}
        label={name}
        valueText={isSet ? format(set) : unset}
        value={[slider.value]}
        // Edge alignment hides the thumb until it is measured, which a test without layout never does.
        thumbAlignment="center"
        onValueChange={(next) => onMove(Array.isArray(next) ? next[0] : next)}
      />
    </div>
  )
}

function Form({ chatId, onClose }: { chatId: string | undefined; onClose(): void }): React.JSX.Element {
  const { options, set } = useChatOptions(chatId)
  const stored = options.sampling
  const [values, setValues] = useState(
    () =>
      Object.fromEntries(
        sliders.map(({ key, start }) => [key, orDefault(stored?.[key] ?? null, start)])
      ) as Record<SliderKey, number | null>
  )
  const [maxTokens, setMaxTokens] = useState(stored?.maxTokens ?? null)
  const [seed, setSeed] = useState(stored?.seed == null ? '' : String(stored.seed))
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const seedId = useId()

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
    setValues({ temperature: null, topP: null, minP: null, topK: null, repeatPenalty: null })
    setMaxTokens(null)
    setSeed('')
  }

  return (
    <>
      <DialogTitle>Custom style</DialogTitle>
      <div className="flex flex-col gap-3">
        {sliders.map(({ key, name, step, start }) => {
          const value = values[key]
          const { min, max } = samplingRanges[key]
          return (
            <SliderRow
              key={key}
              name={name}
              unset="Default"
              set={value}
              from={start}
              format={(shown) => shown.toFixed(step < 1 ? 2 : 0)}
              onReset={() => setValues({ ...values, [key]: null })}
              onMove={(next) => setValues({ ...values, [key]: orDefault(round2(next), start) })}
              min={min}
              max={max}
              step={step}
              value={value ?? start}
            />
          )
        })}
        <SliderRow
          name="Longest answer"
          unset="No limit"
          set={maxTokens}
          from={samplingRanges.maxTokens.max}
          format={(shown) => `${Math.round(shown).toLocaleString('en-US')} tokens`}
          onReset={() => setMaxTokens(null)}
          onMove={(stop) => setMaxTokens(tokenStops[stop] ?? null)}
          min={0}
          max={tokenStops.length}
          step={1}
          value={stopOf(maxTokens)}
        />
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={seedId} className="text-[13px] font-normal">
            Seed
          </Label>
          <input
            id={seedId}
            type="text"
            inputMode="numeric"
            placeholder="Random"
            value={seed}
            onChange={(event) => {
              const text = event.target.value.trim()
              if (isSeed(text)) setSeed(text)
            }}
            className="h-8 w-44 rounded-md border border-input bg-background px-2.5 text-right text-[13px] tabular-nums outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      </div>
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          {"Couldn't save. Try again."}
        </p>
      )}
      <DialogFooter className="mx-0 mb-0 border-t-0 bg-transparent p-0">
        <Button variant="ghost" className="mr-auto" onClick={resetAll}>
          Reset all
        </Button>
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button disabled={saving} onClick={save}>
          Save
        </Button>
      </DialogFooter>
    </>
  )
}

/** The form starts from the stored sampling, so it starts over if that arrives after the dialog opened. */
function Keyed(props: { chatId: string | undefined; onClose(): void }): React.JSX.Element {
  const { options } = useChatOptions(props.chatId)
  return <Form key={`${props.chatId ?? ''}:${JSON.stringify(options.sampling ?? null)}`} {...props} />
}

/**
 * A chat's own sampling. The form mounts with the dialog, so it starts from what the chat stores each time it opens,
 * and nothing is saved before Save.
 */
export function CustomStyleDialog({
  chatId,
  open,
  onOpenChange
}: {
  chatId: string | undefined
  open: boolean
  onOpenChange(open: boolean): void
}): React.JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100%-2rem)] overflow-y-auto sm:max-w-[420px]">
        <Keyed chatId={chatId} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}
