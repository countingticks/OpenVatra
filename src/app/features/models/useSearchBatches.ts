import { useCallback, useEffect, useRef, useState } from 'react'
import { coreApi } from '@app/core/coreApi'
import { useAppDispatch } from '@app/store/hooks'
import type { HfSearchBody } from '@app/core/generated'
import type { Sort } from './searchRows'

export interface SearchBatches {
  /** Those answered so far, in order. */
  batches: readonly HfSearchBody[]
  loading: boolean
  /** Of the newest request; undefined once another starts. */
  error: unknown
  /** Asks for the batch after the last one; true once it is in `batches`, false when it failed. */
  loadNext: () => Promise<boolean>
}

interface Shown {
  batches: readonly HfSearchBody[]
  loading: boolean
  error: unknown
}

/**
 * Core answers a search ten repos at a time; this keeps the batches of one query and sort, one request at a time, through
 * the cache of `searchHf` (a batch asked for twice sends nothing). The first batch is asked for on mount.
 */
export function useSearchBatches(query: string, sort: Sort): SearchBatches {
  const dispatch = useAppDispatch()
  const [shown, setShown] = useState<Shown>({ batches: [], loading: true, error: undefined })
  const mine = useRef({
    batches: [] as readonly HfSearchBody[],
    pending: null as Promise<boolean> | null,
    alive: true
  })

  const loadNext = useCallback((): Promise<boolean> => {
    const state = mine.current
    if (state.pending) return state.pending
    const page = state.batches.length
    if (page > 0 && !state.batches[page - 1].hasMore) return Promise.resolve(false)
    setShown((now) => ({ ...now, loading: true, error: undefined }))
    const request = dispatch(
      coreApi.endpoints.searchHf.initiate({ q: query, sort, page }, { subscribe: false })
    )
    state.pending = request.unwrap().then(
      (body) => {
        state.pending = null
        if (!state.alive) return false
        state.batches = [...state.batches, body]
        setShown({ batches: state.batches, loading: false, error: undefined })
        return true
      },
      (error: unknown) => {
        state.pending = null
        if (state.alive) setShown((now) => ({ ...now, loading: false, error }))
        return false
      }
    )
    return state.pending
  }, [dispatch, query, sort])

  useEffect(() => {
    const state = mine.current
    state.alive = true
    void loadNext()
    return () => {
      state.alive = false
    }
  }, [loadNext])

  return { ...shown, loadNext }
}
