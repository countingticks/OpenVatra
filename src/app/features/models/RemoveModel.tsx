import { nameTitle } from './modelText'
import { Button } from '@app/ui/button'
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
    <div
      role="alert"
      className="flex items-center justify-between gap-4 rounded-md bg-muted/50 p-3 text-sm select-none"
    >
      {/* Only the name gives way, so a long one keeps the question and the buttons on one line. */}
      <p className="flex min-w-0 whitespace-pre">
        <span className="shrink-0">Are you sure you want to remove </span>
        <span className="fade-cut" title={nameTitle(model)}>
          {model.name}
        </span>
        <span className="shrink-0">?</span>
      </p>
      <div className="flex shrink-0 gap-2">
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
