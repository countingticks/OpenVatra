import { useState } from 'react'
import { selectConnection } from '@app/core/connectionSlice'
import { useListModelsQuery } from '@app/core/generated'
import { useAppSelector } from '@app/store/hooks'
import type { ModelInfo } from '@app/core/types'
import { useModels } from './useModels'

/**
 * The open model as last seen, so its page outlives a moment without core (the list is empty then). Null without an
 * id, and for an id that was never in a list.
 */
export function useOpenModel(id: string | null): ModelInfo | null {
  const models = useModels()
  const found = id === null ? undefined : models.find((model) => model.id === id)
  const [kept, setKept] = useState<ModelInfo | null>(null)
  if (found && found !== kept) setKept(found)
  if (id === null) return null
  return found ?? (kept?.id === id ? kept : null)
}

/**
 * True once core, connected, answered with a model list that doesn't hold the id. Without a connection, while core
 * restarts, or when the list can't be read, the model is not gone: its page stays with the model as last seen.
 */
export function useModelGone(id: string | null): boolean {
  const connection = useAppSelector(selectConnection)
  // The newest successful answer: while the next one is on its way this is still the last.
  const { data } = useListModelsQuery(undefined, { skip: connection === null })
  if (id === null || connection === null || !data) return false
  return !data.models.some((model) => model.id === id)
}
