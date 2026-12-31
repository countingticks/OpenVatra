import { nameTitle } from './modelText'
import { RowQuestion } from './RowQuestion'
import type { ModelInfo } from '@app/core/types'

/** The question before removing a model. */
export function RemoveConfirm({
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
    <RowQuestion yes="Remove it" no="Keep it" busy={removing} onYes={onRemove} onNo={onKeep}>
      {/* Only the name gives way, so a long one keeps the question and the buttons on one line. */}
      <p className="flex min-w-0 whitespace-pre">
        <span className="shrink-0">Are you sure you want to remove </span>
        <span className="fade-cut" title={nameTitle(model)}>
          {model.name}
        </span>
        <span className="shrink-0">?</span>
      </p>
    </RowQuestion>
  )
}
