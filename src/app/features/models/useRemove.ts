import { useState } from 'react'
import { failureReason } from './modelText'
import { useRemoveModelMutation } from '@app/core/generated'

/**
 * Removing a model: the question, and the request after it. The question says what it frees and that the Recycle
 * Bin can give it back; a refusal (a run is answering with it) is kept in `problem` for the caller to show.
 */
export function useRemove(id: string): {
  asking: boolean
  ask: () => void
  keep: () => void
  remove: () => void
  removing: boolean
  problem: string | undefined
  /** Forgets the last refusal, when something else is used. */
  clear: () => void
} {
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [removeModel, { isLoading: removing }] = useRemoveModelMutation()

  return {
    asking,
    ask: () => {
      setProblem(undefined)
      setAsking(true)
    },
    keep: () => setAsking(false),
    remove: () => {
      removeModel({ id })
        .unwrap()
        .catch((error: unknown) => setProblem(failureReason(error)))
        .finally(() => setAsking(false))
    },
    removing,
    problem,
    clear: () => setProblem(undefined)
  }
}
