import { useLayoutEffect, useRef } from 'react'
import { ChevronRight } from 'lucide-react'
import { RemoveConfirm } from './RemoveModel'
import { useRemove } from './useRemove'
import { Button } from '@app/ui/button'
import { Fold } from '@app/ui/Fold'
import { formatSize, nameTitle, shortContext, shortReason, stateDot } from './modelText'
import { cn } from '@app/lib/utils'
import type { ModelInfo } from '@app/core/types'

export interface InstalledRowProps {
  model: ModelInfo
  /** Opens the model's page. */
  onOpen: () => void
  /** Takes the focus when the row appears, without scrolling to it. */
  focused?: boolean
}

const detail = 'shrink-0 text-[12.5px] tabular-nums text-muted-foreground'

const stateWords: Record<ModelInfo['state'], string> = {
  ready: 'loaded',
  loading: 'loading',
  error: 'failed',
  stopped: 'not loaded'
}

/** A file in the models folder that could not be read: its reason, and the way to get rid of it. */
export function UnreadableRow({ model }: { model: ModelInfo }): React.JSX.Element {
  const remove = useRemove(model.id)
  const removeButton = useRef<HTMLButtonElement>(null)

  return (
    <li className="flex flex-col">
      <div className="flex h-11 items-center gap-2.5">
        <span className="max-w-[40%] shrink-0 fade-cut font-mono text-[13px]" title={model.id}>
          {model.id}
        </span>
        <span
          className="min-w-0 flex-1 fade-cut text-xs text-destructive select-text"
          title={model.error ?? 'The file could not be read.'}
        >
          {model.error ?? 'The file could not be read.'}
        </span>
        <span className="shrink-0 text-[12.5px] text-muted-foreground tabular-nums">
          {formatSize(model.sizeBytes)}
        </span>
        <Button
          ref={removeButton}
          variant="ghost"
          size="sm"
          className="shrink-0 text-destructive"
          onClick={remove.ask}
        >
          Remove…
        </Button>
      </div>
      <Fold open={remove.asking}>
        {remove.asking ? (
          <div className="pb-2.5">
            <RemoveConfirm
              model={model}
              removing={remove.removing}
              onRemove={remove.remove}
              onKeep={() => {
                remove.keep()
                removeButton.current?.focus()
              }}
            />
          </div>
        ) : null}
      </Fold>
      {remove.problem && (
        <p role="alert" className="pb-2.5 text-xs text-destructive">
          {remove.problem}
        </p>
      )}
    </li>
  )
}

/** One model on one line; a click opens its page. Running models is the model button's job. */
export function InstalledRow({ model, onOpen, focused = false }: InstalledRowProps): React.JSX.Element {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (focused) button.current?.focus({ preventScroll: true })
  }, [focused])

  return (
    <li className="flex flex-col">
      <button
        ref={button}
        type="button"
        aria-label={`${model.name}, ${stateWords[model.state]}. Settings`}
        onClick={onOpen}
        className="-mx-2.5 flex h-11 w-[calc(100%+20px)] items-center gap-2.5 rounded-md px-2.5 text-left text-[13.5px] hover:bg-hover-fill focus-visible:bg-focus-fill focus-visible:outline-hidden"
      >
        <span className="min-w-0 fade-cut" title={nameTitle(model)}>
          {model.name}
        </span>
        {model.state !== 'stopped' && (
          <span aria-hidden className={cn('size-[7px] shrink-0 rounded-full', stateDot(model.state))} />
        )}
        {model.state === 'loading' && (
          <span className="shrink-0 text-xs text-muted-foreground">Loading…</span>
        )}
        {model.state === 'error' && (
          <span className="shrink-0 text-xs text-destructive" title={model.error ?? undefined}>
            {shortReason(model.error ?? '')}
          </span>
        )}
        {model.tags.map((tag) => (
          <span key={tag} className="shrink-0 text-xs text-muted-foreground">
            {tag}
          </span>
        ))}
        <span aria-hidden className="min-w-0 flex-1" />
        <span
          className={cn(detail, 'min-w-[52px] text-right')}
          title={
            model.context
              ? `Loads with ${model.context.context.toLocaleString('en-US')} tokens of context`
              : undefined
          }
        >
          {model.context ? shortContext(model.context.context) : ''}
        </span>
        <span className={cn(detail, 'min-w-[52px] text-right')}>{formatSize(model.sizeBytes)}</span>
        <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </li>
  )
}
