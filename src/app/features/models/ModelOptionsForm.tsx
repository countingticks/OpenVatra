import { useState } from 'react'
import { ArgsField } from './ArgsField'
import { ContextField } from './ContextField'
import { FasterAnswers } from './FasterAnswers'
import { FileNameRow } from './FileNameRow'
import { KVCacheField } from './KVCacheField'
import { ModelMemory } from './ModelMemory'
import { NameField } from './NameField'
import { PlacementSelect } from './PlacementSelect'
import { ThinkingBudgetField } from './ThinkingBudgetField'
import { useModelFit } from './useModelFit'
import type { ModelOptions } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'

interface ModelOptionsFormProps {
  model: ModelInfo
  options: ModelOptions | undefined
  /** Saves the model's new options, or undefined when nothing is set; rejects when core refuses. */
  onChange: (next: ModelOptions | undefined) => Promise<void>
  /** Tells why a save was refused, for every field but the name and the extra arguments: those show their own. */
  onRefused: (error: unknown) => void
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

/** A model's own settings as quiet rows: the memory line, its file and name, context size, cache and placement (chat models), and its arguments. */
export function ModelOptionsForm({
  model,
  options,
  onChange,
  onRefused
}: ModelOptionsFormProps): React.JSX.Element {
  const [draft, setDraft] = useState<number>()
  const fit = useModelFit(model, options, draft, false)
  const kvSet = options?.kvCache && options.kvCache !== 'auto' ? options.kvCache : undefined
  const setByArguments =
    kvSet !== undefined &&
    fit.currentChoice?.cacheK !== undefined &&
    fit.currentChoice.cacheV !== undefined &&
    (fit.currentChoice.cacheK !== kvSet || fit.currentChoice.cacheV !== kvSet)

  function save(fields: Partial<ModelOptions>): void {
    onChange(withFields(options, fields)).catch(onRefused)
  }

  return (
    <div
      role="group"
      aria-label={`Options for ${model.name}`}
      className="mt-0.5 flex flex-col *:last:border-b-0"
    >
      {model.kind === 'chat' && <ModelMemory choice={fit.choice} problem={fit.problem} />}
      <FileNameRow file={model.id} />
      <NameField
        name={model.name}
        custom={options?.name}
        onCommit={(name) => onChange(withFields(options, { name }))}
      />
      {model.kind === 'chat' && (
        <>
          <ContextField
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
  )
}
