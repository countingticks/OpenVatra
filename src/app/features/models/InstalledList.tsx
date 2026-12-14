import { useState } from 'react'
import { InstalledRow, UnreadableRow } from './InstalledRow'
import { Pager } from './Pager'
import { installedOrder, installedPerPage } from './installedModels'
import { useCoreState } from '@app/core/useCoreState'
import { useLlamacppSettings } from './useLlamacppSettings'
import { useModels } from './useModels'
import { cn } from '@app/lib/utils'
import type { ModelOptions } from '@app/core/generated'

/**
 * Every model core found, five to a page: the loaded one first, then chat models, embedding models and unreadable
 * files. One row's options are open. The page lives in the caller, so it survives a trip to Get more models.
 */
export function InstalledList({
  page,
  onPage
}: {
  page: number
  onPage: (page: number) => void
}): React.JSX.Element {
  const { value: settings, update } = useLlamacppSettings()
  const core = useCoreState()
  const models = useModels()
  // The open row and the page it is on: another page closes it without anyone having to reset it.
  const [open, setOpen] = useState<{ id: string; page: number } | null>(null)

  const ordered = installedOrder(models)
  const pages = Math.max(1, Math.ceil(ordered.length / installedPerPage))
  // Models went away while a later page was shown: the last page is.
  const shown = Math.min(Math.max(0, page), pages - 1)
  const first = shown * installedPerPage
  const rows = ordered.slice(first, first + installedPerPage)

  function setOptions(id: string, next: ModelOptions | undefined): Promise<void> {
    // The patch carries the whole map: one model's change can't drop another's.
    const others = Object.fromEntries(Object.entries(settings.options).filter(([key]) => key !== id))
    return update({ options: next ? { ...others, [id]: next } : others })
  }

  let empty: string | null = null
  if (core?.status === 'problem') empty = `The models service has a problem: ${core.reason}`
  else if (core?.status !== 'ready') empty = 'Starting the models service…'
  else if (models.length === 0) empty = 'No models yet'

  if (empty) {
    return (
      <p
        role={core?.status === 'problem' ? 'alert' : 'status'}
        className={cn(
          'py-6 text-center text-[13px]',
          core?.status === 'problem' ? 'text-destructive' : 'text-muted-foreground'
        )}
      >
        {empty}
      </p>
    )
  }

  return (
    <div className="flex flex-col">
      <ul
        aria-label="Installed models"
        // A new page fades in; with more than one the list keeps five rows of height, so the arrows stay put.
        key={shown}
        className={cn('flex flex-col', pages > 1 && 'min-h-[220px] animate-in duration-150 fade-in-0')}
      >
        {rows.map((model) =>
          model.kind === 'unreadable' ? (
            <UnreadableRow key={model.id} model={model} />
          ) : (
            <InstalledRow
              key={model.id}
              model={model}
              options={settings.options[model.id]}
              onOptions={(next) => setOptions(model.id, next)}
              expanded={open?.id === model.id && open.page === shown}
              onToggle={() =>
                setOpen(open?.id === model.id && open.page === shown ? null : { id: model.id, page: shown })
              }
            />
          )
        )}
      </ul>
      <Pager
        page={shown}
        pages={pages}
        text={`${first + 1}–${first + rows.length} of ${ordered.length}`}
        onPage={onPage}
      />
    </div>
  )
}
