import { useId, useState } from 'react'
import { Button } from '@app/ui/button'
import { Hint } from '@app/ui/Hint'
import { failureReason, pickerDetail, shortContext, shortReason, stateDot } from './modelText'
import { cn } from '@app/lib/utils'
import type { ModelInfo } from '@app/core/types'

/** One model as an option, on one line: the dot, its name, then its context, or a short reason it failed. */
function PickerOption({
  model,
  selected,
  onPick
}: {
  model: ModelInfo
  selected: boolean
  onPick(id: string): Promise<void>
}): React.JSX.Element {
  const id = useId()
  const [pickFailure, setPickFailure] = useState<string>()

  async function pick(): Promise<void> {
    setPickFailure(undefined)
    try {
      await onPick(model.id)
    } catch (error) {
      setPickFailure(failureReason(error))
    }
  }

  const loadError = model.state === 'error' ? model.error || 'Failed to load' : undefined
  const full = pickFailure ?? loadError
  const short = pickFailure ? "Couldn't switch" : loadError ? shortReason(loadError) : undefined
  const detail = pickerDetail(model)
  // aria-description (ARIA 1.3) replaces aria-describedby, so the short reason is not read out as well. Spread, because
  // the lint rule's attribute table predates it and rejects it on role option.
  const description = { 'aria-description': full ?? detail }

  return (
    <Hint label={full ?? null}>
      <button
        type="button"
        role="option"
        aria-selected={selected}
        aria-labelledby={`${id}-name`}
        {...description}
        onClick={() => void pick()}
        className={cn(
          'relative flex h-[30px] w-full shrink-0 items-center gap-2 rounded-sm px-2 text-left hover:bg-accent focus-visible:bg-focus-fill focus-visible:outline-hidden',
          selected && 'bg-accent'
        )}
      >
        <span aria-hidden className={cn('size-[7px] shrink-0 rounded-full', stateDot(model.state))} />
        <span
          id={`${id}-name`}
          className="min-w-0 flex-1 truncate text-[13px] font-medium"
          title={full ? undefined : model.name}
        >
          {model.name}
        </span>
        {short ? (
          <span aria-hidden className="shrink-0 text-xs text-destructive">
            {short}
          </span>
        ) : model.context ? (
          <span aria-hidden title={detail} className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {shortContext(model.context.context)}
          </span>
        ) : null}
        {pickFailure && (
          <span role="alert" className="sr-only">
            {pickFailure}
          </span>
        )}
      </button>
    </Hint>
  )
}

/** The chat models core found, shown in the model button's popover while core is ready. */
export function ModelPicker({
  models,
  selected,
  onPick,
  onManage
}: {
  models: ModelInfo[]
  selected: string | null
  onPick(id: string): Promise<void>
  /** "Manage models…": opens Settings › Models. */
  onManage(): void
}): React.JSX.Element {
  return (
    <>
      {models.length === 0 ? (
        <p className="text-xs text-muted-foreground">No chat models found.</p>
      ) : (
        // 158px = five 30px rows and four 2px gaps: the sixth row brings the scrollbar.
        <div
          role="listbox"
          aria-label="Models"
          className="flex max-h-[158px] flex-col gap-0.5 overflow-y-auto"
        >
          {models.map((model) => (
            <PickerOption key={model.id} model={model} selected={model.id === selected} onPick={onPick} />
          ))}
        </div>
      )}
      <div role="separator" className="h-px bg-border" />
      <Button
        variant="ghost"
        size="sm"
        className="justify-start focus-visible:border-transparent focus-visible:bg-focus-fill focus-visible:ring-0 focus-visible:outline-hidden focus-visible:transition-none dark:focus-visible:bg-focus-fill"
        onClick={onManage}
      >
        Manage models…
      </Button>
    </>
  )
}
