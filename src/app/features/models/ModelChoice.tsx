import { RadioGroup, RadioGroupOption } from '@app/ui/radio-group'
import { formatSize } from './modelText'
import type { OfferedModel } from './offeredModels'

interface ModelChoiceProps {
  offered: OfferedModel[]
  chosenId: string
  onChoose: (id: string) => void
  /** The engine's size when it comes along; part of every size shown. */
  engineBytes: number
}

/** The models to choose from, side by side in the message box's place; one model alone is plain text. */
export function ModelChoice({
  offered,
  chosenId,
  onChoose,
  engineBytes
}: ModelChoiceProps): React.JSX.Element {
  const size = (offeredModel: OfferedModel): string => formatSize(offeredModel.entry.sizeBytes + engineBytes)

  if (offered.length === 1) {
    const [{ entry }] = offered
    return (
      <div className="flex h-11 min-w-0 flex-1 flex-col justify-center px-2.5">
        <span className="fade-cut text-[13.5px] leading-[19px] font-medium" title={entry.name}>
          {entry.name}
        </span>
        <span className="text-xs leading-4 text-muted-foreground tabular-nums">{size(offered[0]!)}</span>
      </div>
    )
  }

  return (
    <RadioGroup
      aria-label="Model"
      value={chosenId}
      onValueChange={(value) => onChoose(String(value))}
      className="flex min-w-0 flex-1 gap-1 max-[624px]:basis-full"
    >
      {offered.map((offeredModel) => {
        const { entry, word } = offeredModel
        return (
          <RadioGroupOption
            key={entry.id}
            value={entry.id}
            aria-label={`${entry.name}, ${word}, ${size(offeredModel)}`}
            className="group/choice flex min-h-11 min-w-0 flex-1 cursor-default flex-col items-start justify-center rounded-[10px] px-2.5 text-left not-data-checked:hover:bg-hover-fill not-data-checked:focus-visible:bg-focus-fill data-checked:bg-accent data-checked:focus-visible:bg-focus-fill dark:data-checked:bg-foreground/9 dark:data-checked:focus-visible:bg-focus-fill"
          >
            <span
              className="max-w-full fade-cut text-[13.5px] leading-[19px] font-medium text-muted-foreground group-data-checked/choice:text-foreground"
              title={entry.name}
            >
              {entry.name}
            </span>
            <span className="text-xs leading-4 text-muted-foreground tabular-nums">
              {word} · {size(offeredModel)}
            </span>
          </RadioGroupOption>
        )
      })}
    </RadioGroup>
  )
}
