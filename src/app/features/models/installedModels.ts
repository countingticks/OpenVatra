import type { ModelInfo } from '@app/core/types'

export const installedPerPage = 5

const byName = (a: ModelInfo, b: ModelInfo): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })

const loaded = (model: ModelInfo): boolean => model.state === 'ready' || model.state === 'loading'

/**
 * The order of the Installed list: the loading or ready chat model, other chat models, embedding models (a loaded one
 * first), then unreadable files; each group by name.
 */
export function installedOrder(models: readonly ModelInfo[]): ModelInfo[] {
  const chat = models.filter((model) => model.kind === 'chat').sort(byName)
  const embedding = models.filter((model) => model.kind === 'embedding').sort(byName)
  return [
    ...chat.filter(loaded),
    ...chat.filter((model) => !loaded(model)),
    ...embedding.filter(loaded),
    ...embedding.filter((model) => !loaded(model)),
    ...models.filter((model) => model.kind === 'unreadable').sort(byName)
  ]
}

/** The page of the Installed list that holds a model; undefined when it is not listed. */
export function installedPageOf(models: readonly ModelInfo[], id: string): number | undefined {
  const index = installedOrder(models).findIndex((model) => model.id === id)
  return index < 0 ? undefined : Math.floor(index / installedPerPage)
}

/** The first model on a page of the Installed list, the page held at the last one; undefined when there are none. */
export function firstOnPage(models: readonly ModelInfo[], page: number): string | undefined {
  const pages = Math.max(1, Math.ceil(models.length / installedPerPage))
  const shown = Math.min(Math.max(0, page), pages - 1)
  return installedOrder(models)[shown * installedPerPage]?.id
}
