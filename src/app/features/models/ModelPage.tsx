import { useRef, useState } from 'react'
import { ModelOptionsForm } from './ModelOptionsForm'
import { RemoveConfirm } from './RemoveModel'
import { useRemove } from './useRemove'
import { failureReason } from './modelText'
import { useLlamacppSettings } from './useLlamacppSettings'
import { useOpenModel } from './useOpenModel'
import { Button } from '@app/ui/button'
import { Fold } from '@app/ui/Fold'
import { usePlatform } from '@app/platform/usePlatform'
import { showMessage } from '@app/ui/messages'
import { useUnloadModelMutation, type ModelOptions } from '@app/core/generated'

/** A model's settings on a page of its own: its options as rows, and under them Reset, Unload and Remove. */
export function ModelPage({ id }: { id: string }): React.JSX.Element {
  const model = useOpenModel(id)
  const { core } = usePlatform()
  const { value: settings, update } = useLlamacppSettings()
  const [problem, setProblem] = useState<string>()
  // Reset starts the fields anew: a Custom box or a half-typed number goes with it.
  const [resets, setResets] = useState(0)
  const [unload, { isLoading: unloading }] = useUnloadModelMutation()
  const remove = useRemove(id)
  const removeButton = useRef<HTMLButtonElement>(null)

  if (!model) return <div />

  const options = settings.options[id]
  const loaded = model.state === 'ready' || model.state === 'loading'

  function forget(): void {
    setProblem(undefined)
    remove.clear()
  }

  function save(next: ModelOptions | undefined): Promise<void> {
    forget()
    // The patch carries the whole map: one model's change can't drop another's.
    const others = Object.fromEntries(Object.entries(settings.options).filter(([key]) => key !== id))
    return update({ options: next ? { ...others, [id]: next } : others })
  }

  function refused(error: unknown): void {
    setProblem(failureReason(error))
  }

  function reset(): void {
    setResets((count) => count + 1)
    save(undefined).catch(refused)
  }

  function unloadModel(): void {
    forget()
    unload({ id }).unwrap().catch(refused)
  }

  return (
    <div className="flex flex-col">
      {/* State, not news: no role="alert". */}
      {model.state === 'error' && model.error && (
        <p className="mb-3 flex items-center gap-2 text-xs text-destructive">
          <span className="select-text">{model.error}</span>
          {core.openCoreLog && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                core.openCoreLog?.().catch(() => showMessage({ text: "Couldn't open the log", error: true }))
              }
            >
              Open log
            </Button>
          )}
        </p>
      )}
      <ModelOptionsForm key={resets} model={model} options={options} onChange={save} onRefused={refused} />
      <div className="mt-4 flex items-center justify-between gap-2">
        <div className="-ml-2.5 flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            disabled={options === undefined}
            onClick={reset}
          >
            Reset to defaults
          </Button>
          {loaded && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              disabled={unloading}
              onClick={unloadModel}
            >
              Unload
            </Button>
          )}
        </div>
        <Button
          ref={removeButton}
          variant="ghost"
          size="sm"
          className="-mr-2.5 text-destructive"
          onClick={() => {
            forget()
            remove.ask()
          }}
        >
          Remove…
        </Button>
      </div>
      <Fold open={remove.asking}>
        {remove.asking ? (
          <div className="pt-3">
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
      {(problem ?? remove.problem) && (
        <p role="alert" className="pt-3 text-xs text-destructive">
          {problem ?? remove.problem}
        </p>
      )}
    </div>
  )
}
