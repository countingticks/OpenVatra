import { useState } from 'react'
import { ArgsField } from './ArgsField'
import { ContextField } from './ContextField'
import { FasterAnswers } from './FasterAnswers'
import { KVCacheField } from './KVCacheField'
import { ModelMemory } from './ModelMemory'
import { PlacementSelect } from './PlacementSelect'
import { ThinkingBudgetField } from './ThinkingBudgetField'
import { useModelFit } from './useModelFit'
import type { ModelOptions } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'

interface ModelOptionsFormProps {
  id: string
  model: ModelInfo
  options: ModelOptions | undefined
  /** Whether the options are open: a folded form asks core nothing. */
  expanded: boolean
  /** Saves the model's new options, or undefined when nothing is set; rejects when core refuses. */
  onChange: (next: ModelOptions | undefined) => Promise<void>
  /** Tells why a save of any field but the extra arguments was refused; the arguments show their own refusal. */
  onRefused: (error: unknown) => void
  /** The buttons under the fields. */
  footer?: React.ReactNode
}

/** The options with some fields replaced; undefined keys are dropped, and undefined is returned when none is left. */
function withFields(
  options: ModelOptions | undefined,
  fields: Partial<ModelOptions>
): ModelOptions | undefined {
  const next = Object.fromEntries(
    Object.entries({ ...options, ...fields }).filter(([, value]) => value !== undefined)
  ) as ModelOptions
  return Object.keys(next).length > 0 ? next : undefined
}

/** A model's own settings as quiet rows: the memory line, context size, cache and placement (chat models), and its arguments. */
export function ModelOptionsForm({
  id,
  model,
  options,
  expanded,
  onChange,
  onRefused,
  footer
}: ModelOptionsFormProps): React.JSX.Element {
  const [draft, setDraft] = useState<number>()
  const fit = useModelFit(model, options, draft, !expanded)
  const kvSet = options?.kvCache && options.kvCache !== 'auto' ? options.kvCache : undefined
  const setByArguments =
    kvSet !== undefined &&
    fit.choice?.cacheK !== undefined &&
    fit.choice.cacheV !== undefined &&
    (fit.choice.cacheK !== kvSet || fit.choice.cacheV !== kvSet)

  function save(fields: Partial<ModelOptions>): void {
    onChange(withFields(options, fields)).catch(onRefused)
  }

  return (
    <div id={id} role="group" aria-label={`Options for ${model.name}`} className="mt-2 flex flex-col gap-3.5">
      <div className="flex flex-col *:last:border-b-0">
        {model.kind === 'chat' && (
          <>
            <ModelMemory choice={fit.choice} problem={fit.problem} />
            <ContextField
              // Closing the options forgets that the user was in Custom: a stored 32k reads as 32k when reopened.
              key={`context-${expanded}`}
              value={options?.context}
              maxContext={model.maxContext}
              autoContext={fit.autoContext}
              onCommit={(context) => save({ context })}
              onDraft={setDraft}
            />
            <KVCacheField
              value={options?.kvCache}
              autoCache={fit.autoCache}
              setByArguments={setByArguments}
              onChange={(kvCache) => save({ kvCache })}
            />
            <PlacementSelect
              value={options?.placement}
              moe={model.moe}
              onChange={(placement) => save({ placement })}
            />
            {(model.thinking?.mode === 'toggle' || model.thinking?.mode === 'always') && (
              <ThinkingBudgetField
                key={`thinking-${expanded}`}
                value={options?.thinkingBudget}
                onCommit={(thinkingBudget) => save({ thinkingBudget })}
              />
            )}
            <FasterAnswers
              value={options?.speculative}
              onChange={(speculative) => save({ speculative })}
              turnedOff={model.context?.speculativeOff === true}
            />
          </>
        )}
        <ArgsField
          label="Extra arguments"
          value={options?.args ?? ''}
          placeholder="--temp 0.7 --jinja"
          onCommit={(text) => onChange(withFields(options, { args: text || undefined }))}
        />
      </div>
      {footer}
    </div>
  )
}
