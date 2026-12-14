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
    <div role="alert" className="flex flex-col gap-2 rounded-md bg-muted/50 p-3 text-sm">
      <p>Are you sure you want to remove {model.name}?</p>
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
