import { useId, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { ModelOptionsForm } from './ModelOptionsForm'
import { Button } from '@app/ui/button'
import { Fold } from '@app/ui/Fold'
import { failureReason, formatSize, shortContext, stateDot } from './modelText'
import { useRemoveModelMutation, useUnloadModelMutation, type ModelOptions } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import type { ModelInfo } from '@app/core/types'

export interface InstalledRowProps {
  model: ModelInfo
  options: ModelOptions | undefined
  /** Saves the model's options (undefined clears them); a rejected promise is shown in the panel. */
  onOptions: (next: ModelOptions | undefined) => Promise<void> | void
  expanded: boolean
  onToggle: () => void
}

const detail = 'shrink-0 text-[12.5px] tabular-nums text-muted-foreground'

const stateWords: Record<ModelInfo['state'], string> = {
  ready: 'loaded',
  loading: 'loading',
  error: 'failed',
  stopped: 'not loaded'
}

/**
 * Removing a model: the question, and the request after it. The question says what it frees and that the Recycle
 * Bin can give it back; a refusal (a run is answering with it) is shown under the row.
 */
function useRemove(model: ModelInfo): {
  asking: boolean
  ask: () => void
  keep: () => void
  remove: () => void
  removing: boolean
  problem: string | undefined
} {
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [removeModel, { isLoading: removing }] = useRemoveModelMutation()

  return {
    asking,
    ask: () => {
      setProblem(undefined)
      setAsking(true)
    },
    keep: () => setAsking(false),
    remove: () => {
      removeModel({ id: model.id })
        .unwrap()
        .catch((error: unknown) => setProblem(failureReason(error)))
        .finally(() => setAsking(false))
    },
    removing,
    problem
  }
}

function RemoveConfirm({
  model,
  removing,
  onRemove,
  onKeep
}: {
  model: ModelInfo
  removing: boolean
  onRemove: () => void
  onKeep: () => void
}): React.JSX.Element {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-md bg-muted/50 p-3 text-sm">
      <p>
        Remove {model.name}? This frees about {formatSize(model.sizeBytes)}. It goes to the Recycle Bin.
      </p>
      <div className="flex gap-2">
        <Button variant="destructive" size="sm" disabled={removing} onClick={onRemove}>
          Remove it
        </Button>
        <Button variant="outline" size="sm" disabled={removing} onClick={onKeep}>
          Keep it
        </Button>
      </div>
    </div>
  )
}

/** A file in the models folder that could not be read: its reason, and the way to get rid of it. */
export function UnreadableRow({ model }: { model: ModelInfo }): React.JSX.Element {
  const remove = useRemove(model)
  const removeButton = useRef<HTMLButtonElement>(null)

  return (
    <li className="flex flex-col">
      <div className="flex h-11 items-center gap-2.5">
        <span className="max-w-[40%] shrink-0 truncate font-mono text-[13px]" title={model.id}>
          {model.id}
        </span>
        <span
          className="min-w-0 flex-1 truncate text-xs text-destructive"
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

/** One model on one line, with its options folded under it. Running models is the model button's job. */
export function InstalledRow({
  model,
  options,
  onOptions,
  expanded,
  onToggle
}: InstalledRowProps): React.JSX.Element {
  const optionsId = useId()
  const [problem, setProblem] = useState<string>()
  const [unload, { isLoading: unloading }] = useUnloadModelMutation()
  const remove = useRemove(model)
  const removeButton = useRef<HTMLButtonElement>(null)
  const loaded = model.state === 'ready' || model.state === 'loading'

  function save(next: ModelOptions | undefined): Promise<void> {
    setProblem(undefined)
    return Promise.resolve(onOptions(next))
  }

  function refused(error: unknown): void {
    setProblem(failureReason(error))
  }

  function unloadModel(): void {
    setProblem(undefined)
    unload({ id: model.id })
      .unwrap()
      .catch((error: unknown) => setProblem(failureReason(error)))
  }

  return (
    <li className="flex flex-col">
      <button
        type="button"
        aria-label={`${model.name}, ${stateWords[model.state]}. Settings`}
        aria-expanded={expanded}
        aria-controls={optionsId}
        onClick={onToggle}
        className="-mx-2.5 flex h-11 w-[calc(100%+20px)] items-center gap-2.5 rounded-md px-2.5 text-left text-[13.5px] hover:bg-hover-fill focus-visible:bg-focus-fill focus-visible:outline-hidden"
      >
        <span className="min-w-0 truncate" title={model.id}>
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
            Failed to load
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
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform',
            expanded && 'rotate-90'
          )}
        />
      </button>

      {/* Always mounted so it can animate shut: grid rows go 0fr <-> 1fr. While closed it is hidden from assistive
          technology and can't take focus (inert). */}
      <div
        aria-hidden={!expanded}
        inert={!expanded}
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-200 ease-out',
          expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        )}
      >
        <div className="overflow-hidden">
          <ModelOptionsForm
            id={optionsId}
            model={model}
            options={options}
            expanded={expanded}
            onChange={save}
            onRefused={refused}
            footer={
              <>
                {problem && (
                  <p role="alert" className="text-xs text-destructive">
                    {problem}
                  </p>
                )}
                <div className="flex items-center justify-between gap-2">
                  <Button
                    ref={removeButton}
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    onClick={remove.ask}
                  >
                    Remove model…
                  </Button>
                  <div className="flex gap-2">
                    {loaded && (
                      <Button variant="ghost" size="sm" disabled={unloading} onClick={unloadModel}>
                        Unload
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={options === undefined}
                      onClick={() => save(undefined).catch(refused)}
                    >
                      Reset to defaults
                    </Button>
                  </div>
                </div>
                {remove.asking && (
                  <RemoveConfirm
                    model={model}
                    removing={remove.removing}
                    onRemove={remove.remove}
                    onKeep={() => {
                      remove.keep()
                      removeButton.current?.focus()
                    }}
                  />
                )}
              </>
            }
          />
        </div>
      </div>
      {remove.problem && (
        <p role="alert" className="pb-2.5 text-xs text-destructive">
          {remove.problem}
        </p>
      )}
    </li>
  )
}
