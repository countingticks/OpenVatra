import { Button } from '@app/ui/button'
import { formatSize } from './modelText'
import type { ModelInfo } from '@app/core/types'

/** The question before removing a model: what it frees, and that the Recycle Bin can give it back. */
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
