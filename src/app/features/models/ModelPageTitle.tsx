import { formatSize, shortReason } from './modelText'
import type { ModelInfo } from '@app/core/types'

/** What follows the name on a model's page: its size, and whether it is loaded: "4.7 GB · Loaded". */
export function ModelPageTitle({ model }: { model: ModelInfo }): React.JSX.Element {
  return (
    <span className="ml-2.5 shrink-0 text-xs text-muted-foreground">
      {formatSize(model.sizeBytes)}
      {model.state === 'ready' && ' · Loaded'}
      {model.state === 'loading' && ' · Loading…'}
      {model.state === 'error' && (
        <>
          {' · '}
          <span className="text-destructive" title={model.error ?? undefined}>
            {shortReason(model.error ?? '')}
          </span>
        </>
      )}
    </span>
  )
}
