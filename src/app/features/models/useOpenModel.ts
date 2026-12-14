import { useState } from 'react'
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
