import { useEffect, useState } from 'react'
import { coreApi } from '@app/core/coreApi'
import { useAppSelector } from '@app/store/hooks'
import { useReducedMotion } from '@app/ui/useReducedMotion'
import { useModels } from './useModels'

/** 250 ms until core's "done" arrives at the latest, 400 ms for the burst, and a little. */
export const burstMs = 700

/**
 * Whether to show the welcome page: while `wanted`, and for `burstMs` after a download ended the need for it. `finished`
 * is that download's id during the hold, else undefined.
 * Core announces the new model before it marks the download done, so the item may still read downloading.
 */
export function useHeldWelcome(wanted: boolean): { shown: boolean; finished: string | undefined } {
  const still = useReducedMotion()
  const hasChatModel = useModels().some((model) => model.kind === 'chat')
  // Ids and states are strings, so progress events don't render the chat screen again.
  const downloadingId = useAppSelector((state) => {
    const items = coreApi.endpoints.listDownloads.select()(state).data?.items
    const moving = items?.find(
      (item) => item.id !== 'engine-cuda' && (item.state === 'downloading' || item.state === 'verifying')
    )
    return moving?.id ?? null
  })
  const [previousId, setPreviousId] = useState(downloadingId)
  // The id may already be gone in the render where the need ends, when the item turned done in the same event.
  const candidate = downloadingId ?? previousId
  const candidateState = useAppSelector((state) =>
    candidate === null
      ? undefined
      : coreApi.endpoints.listDownloads
          .select()(state)
          .data?.items.find((item) => item.id === candidate)?.state
  )
  const [previous, setPrevious] = useState(wanted)
  const [held, setHeld] = useState<string | null>(null)
  if (downloadingId !== previousId) setPreviousId(downloadingId)
  // Decided while rendering, so the chat page is never painted before the hold.
  if (wanted !== previous) {
    setPrevious(wanted)
    const brought =
      candidateState === 'downloading' || candidateState === 'verifying' || candidateState === 'done'
    setHeld(!wanted && !still && hasChatModel && candidate !== null && brought ? candidate : null)
  }

  useEffect(() => {
    if (held === null) return
    // A timer, not frames: those stop in a hidden window.
    const timer = setTimeout(() => setHeld(null), burstMs)
    return () => clearTimeout(timer)
  }, [held])

  return { shown: wanted || held !== null, finished: wanted ? undefined : (held ?? undefined) }
}
