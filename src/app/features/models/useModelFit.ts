import { useEffect, useState } from 'react'
import { useGetModelFitQuery, type Choice, type ModelOptions } from '@app/core/generated'
import type { ModelInfo } from '@app/core/types'
import { failureReason, kvCacheNote } from './modelText'

/** How long after the last keystroke core is asked about the typed size. */
const draftDelayMs = 300

export interface ModelFit {
  /** The newest answer, kept while the next one is on its way. */
  choice: Choice | undefined
  /** The answer to the options on screen; undefined while it is on its way. */
  currentChoice: Choice | undefined
  /** Why the newest request failed; gone when a later request starts. */
  problem: string | undefined
  /** The size Auto would use; undefined until known. */
  autoContext: number | undefined
  /** "Half", "Half / Quarter"; undefined until known. */
  autoCache: string | undefined
}

interface Typed {
  draft: number | undefined
  /** The stored size when it was typed: a draft only counts while the stored size is still that one. */
  stored: ModelOptions['context']
}

/**
 * What core says about the options on screen: the context, placement and cache as they are (a size being typed counts
 * after a pause, so "131072" is not asked as 1, 13, 131 ...). Auto's own size and cache come from at most two more
 * requests, and only when a stored choice hides them. `skip` asks nothing.
 */
export function useModelFit(
  model: ModelInfo,
  options: ModelOptions | undefined,
  draft: number | undefined,
  skip: boolean
): ModelFit {
  const stored = options?.context
  const [typed, setTyped] = useState<Typed>({ draft, stored })
  if (typed.draft !== draft) setTyped({ draft, stored })
  const [settled, setSettled] = useState<Typed>()
  useEffect(() => {
    const timer = setTimeout(() => setSettled(typed), draftDelayMs)
    return () => clearTimeout(timer)
  }, [typed])

  // A cleared draft counts at once; a typed one after the pause.
  const asked =
    draft !== undefined && settled?.draft !== undefined && settled.stored === stored
      ? settled.draft
      : (stored ?? undefined)
  const placement = options?.placement ?? 'auto'
  const kvCache = options?.kvCache && options.kvCache !== 'auto' ? options.kvCache : undefined
  const off = skip || model.kind !== 'chat'
  const context = typeof asked === 'number' ? String(asked) : 'auto'

  const main = useGetModelFitQuery(
    { id: model.id, context, placement, ...(kvCache && { kvCache }) },
    { skip: off }
  )
  const withAutoContext = useGetModelFitQuery(
    { id: model.id, context: 'auto', placement, ...(kvCache && { kvCache }) },
    { skip: off || context === 'auto' }
  )
  const withAutoCache = useGetModelFitQuery(
    { id: model.id, context, placement },
    { skip: off || kvCache === undefined }
  )

  // A failed request leaves its note out, though its query still holds the last answer.
  const contextQuery = context === 'auto' ? main : withAutoContext
  const cacheQuery = kvCache === undefined ? main : withAutoCache
  const autoSource = contextQuery.isError ? undefined : contextQuery.data
  const cacheSource = cacheQuery.isError ? undefined : cacheQuery.data
  return {
    choice: main.data,
    currentChoice: main.currentData,
    problem: main.isError ? failureReason(main.error) : undefined,
    autoContext: autoSource && autoSource.fit !== 'unknown' ? autoSource.context : undefined,
    autoCache: cacheSource && cacheSource.fit !== 'unknown' ? kvCacheNote(cacheSource) : undefined
  }
}
