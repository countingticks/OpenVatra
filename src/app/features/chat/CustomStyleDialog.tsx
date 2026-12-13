import { useId, useState } from 'react'
import type { ChatOptions, ChatSampling } from '@app/core/generated'
import { Button } from '@app/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTitle } from '@app/ui/dialog'
import { Label } from '@app/ui/label'
import { Slider } from '@app/ui/slider'
import { cn } from '@app/lib/utils'
import { samplingRanges } from './chatOptions'
import { useChatOptions } from './useChatOptions'

type SliderKey = 'temperature' | 'topP' | 'minP' | 'topK' | 'repeatPenalty'
type BoxKey = 'maxTokens' | 'seed'

const sliders: readonly { key: SliderKey; name: string; step: number; start: number }[] = [
  { key: 'temperature', name: 'Temperature', step: 0.05, start: 0.8 },
  { key: 'topP', name: 'Top P', step: 0.01, start: 0.95 },
  { key: 'minP', name: 'Min P', step: 0.01, start: 0.05 },
  { key: 'topK', name: 'Top K', step: 1, start: 40 },
  { key: 'repeatPenalty', name: 'Repeat penalty', step: 0.05, start: 1 }
]

const boxes: readonly { key: BoxKey; name: string; hint: string }[] = [
  { key: 'maxTokens', name: 'Longest answer', hint: 'In tokens, thinking included. Empty = no limit.' },
  { key: 'seed', name: 'Seed', hint: 'Same seed, same answer. Empty = random.' }
]

const round2 = (value: number): number => Math.round(value * 100) / 100

/** The text of a box as a whole number in its range, null when empty, undefined when it is neither. */
function parseBox(text: string, key: BoxKey): number | null | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (!/^\d+$/.test(trimmed)) return undefined
  const value = Number(trimmed)
  const { min, max } = samplingRanges[key]
  return value >= min && value <= max ? value : undefined
}

function Form({ chatId, onClose }: { chatId: string | undefined; onClose(): void }): React.JSX.Element {
  const { options, set } = useChatOptions(chatId)
  const stored = options.sampling
  const [values, setValues] = useState<Record<SliderKey, number | null>>(() => ({
    temperature: stored?.temperature ?? null,
    topP: stored?.topP ?? null,
    minP: stored?.minP ?? null,
    topK: stored?.topK ?? null,
    repeatPenalty: stored?.repeatPenalty ?? null
  }))
  const [texts, setTexts] = useState<Record<BoxKey, string>>(() => ({
    maxTokens: stored?.maxTokens == null ? '' : String(stored.maxTokens),
    seed: stored?.seed == null ? '' : String(stored.seed)
  }))
  const [invalid, setInvalid] = useState<Record<BoxKey, boolean>>({ maxTokens: false, seed: false })
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const ids = useId()

  function save(): void {
    const checked = { maxTokens: parseBox(texts.maxTokens, 'maxTokens'), seed: parseBox(texts.seed, 'seed') }
    const bad = { maxTokens: checked.maxTokens === undefined, seed: checked.seed === undefined }
    setInvalid(bad)
    if (bad.maxTokens || bad.seed) return

    const sampling: ChatSampling = {}
    for (const { key } of sliders) {
      const value = values[key]
      if (value !== null) sampling[key] = round2(value)
    }
    if (typeof checked.maxTokens === 'number') sampling.maxTokens = checked.maxTokens
    if (typeof checked.seed === 'number') sampling.seed = checked.seed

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
    setTexts({ maxTokens: '', seed: '' })
    setInvalid({ maxTokens: false, seed: false })
  }

  return (
    <>
      <DialogTitle>Custom style</DialogTitle>
      <div className="flex flex-col gap-3">
        {sliders.map(({ key, name, step, start }) => {
          const value = values[key]
          const { min, max } = samplingRanges[key]
          return (
            <div key={key} className="flex flex-col gap-1">
              {/* As tall as the Reset button, so setting a value doesn't move the rows below. */}
              <div className="flex h-6 items-center justify-between gap-2 text-[13px]">
                <span>{name}</span>
                <span className="flex items-center gap-2 text-muted-foreground">
                  <span>{value === null ? 'Default' : round2(value)}</span>
                  {value !== null && (
                    <Button variant="ghost" size="xs" onClick={() => setValues({ ...values, [key]: null })}>
                      <span className="sr-only">Reset {name}</span>
                      <span aria-hidden>Reset</span>
                    </Button>
                  )}
                </span>
              </div>
              <Slider
                label={name}
                min={min}
                max={max}
                step={step}
                value={[value ?? start]}
                // Edge alignment hides the thumb until it is measured, which a test without layout never does.
                thumbAlignment="center"
                onValueChange={(next) => {
                  const picked = Array.isArray(next) ? next[0] : next
                  setValues({ ...values, [key]: round2(picked) })
                }}
              />
            </div>
          )
        })}
        {boxes.map(({ key, name, hint }) => {
          const { min, max } = samplingRanges[key]
          const inputId = `${ids}-${key}`
          return (
            <div key={key} className="flex flex-col gap-1">
              <Label htmlFor={inputId} className="text-[13px] font-normal">
                {name}
              </Label>
              <input
                id={inputId}
                type="text"
                inputMode="numeric"
                value={texts[key]}
                onChange={(event) => {
                  setTexts({ ...texts, [key]: event.target.value })
                  setInvalid({ ...invalid, [key]: false })
                }}
                aria-invalid={invalid[key] ? true : undefined}
                aria-describedby={`${inputId}-hint`}
                className="h-7 w-40 rounded-md border border-input bg-background px-2 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive"
              />
              <p
                id={`${inputId}-hint`}
                className={cn('text-xs', invalid[key] ? 'text-destructive' : 'text-muted-foreground')}
              >
                {invalid[key] ? `A whole number from ${min} to ${max}.` : hint}
              </p>
            </div>
          )
        })}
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
