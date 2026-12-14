import { useId, useState } from 'react'
import { Button } from '@app/ui/button'
import { Dropdown, type DropdownOption } from '@app/ui/Dropdown'
import { SettingRow } from '@app/ui/SettingRow'
import { useLlamacppSettings } from './useLlamacppSettings'
import { useModels } from './useModels'
import type { LlamacppChange } from './modelSettings'

const auto = 'auto'
// A model's id can be anything, so it never shares a value with Auto.
const valueOf = (id: string): string => `model:${id}`

/** The model that powers document search: Auto (the first embedding model) or one the user picked. */
export function EmbeddingSelect(): React.JSX.Element {
  const { value: settings, update } = useLlamacppSettings()
  const [saveProblem, setSaveProblem] = useState<string>()
  const models = useModels()
  const labelId = useId()

  const embedding = models.filter((model) => model.kind === 'embedding')
  // Same rule as core: the saved choice if it is an embedding model, else Auto = the first one.
  const chosenIsEmbedding = embedding.some((model) => model.id === settings.embeddingModel)
  const chosenProblem = settings.embeddingModel && !chosenIsEmbedding ? settings.embeddingModel : null
  const chosenKind = models.find((model) => model.id === chosenProblem)?.kind

  function change(next: LlamacppChange): void {
    setSaveProblem(undefined)
    update(next).catch((error: Error) => setSaveProblem(error.message))
  }

  const options: DropdownOption<string>[] = [
    { value: auto, label: 'Auto' },
    ...embedding.map((model) => ({ value: valueOf(model.id), label: model.id }))
  ]

  // A refused save replaces the warning about the stored choice.
  let message
  if (saveProblem) message = { text: saveProblem, role: 'alert', tone: 'destructive' } as const
  else if (chosenProblem) {
    message = {
      text:
        chosenKind === 'chat'
          ? `${chosenProblem} is a chat model, so Auto is used`
          : `${chosenProblem} isn't an available embedding model, so Auto is used`,
      role: 'alert',
      tone: 'destructive'
    } as const
  }

  return (
    <SettingRow label="Embedding model" hint="For document search" labelId={labelId} message={message}>
      {embedding.length === 0 ? (
        <span className="text-[13px] text-muted-foreground">None installed</span>
      ) : (
        <div className="flex items-center gap-1">
          {chosenProblem && (
            <Button variant="outline" size="sm" onClick={() => change({ embeddingModel: null })}>
              Reset
            </Button>
          )}
          <Dropdown
            labelledBy={labelId}
            value={chosenIsEmbedding && settings.embeddingModel ? valueOf(settings.embeddingModel) : auto}
            options={options}
            onChange={(next) =>
              change({ embeddingModel: next === auto ? null : next.slice(valueOf('').length) })
            }
          />
        </div>
      )}
    </SettingRow>
  )
}
