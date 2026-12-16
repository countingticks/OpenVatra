import { useEffect, useState } from 'react'
import { coreApi } from '@app/core/coreApi'
import { useAppSelector } from '@app/store/hooks'
import { useReducedMotion } from '@app/ui/useReducedMotion'
import { useModels } from './useModels'

/** 250 ms until core's "done" arrives at the latest, 400 ms for the burst, and a little. */
export const burstMs = 700

/**
 * `wanted`, but still true for `burstMs` after the recommended model's download ended the need for the page.
 * Core announces the new model before it marks the download done, so the item may still read downloading.
 */
export function useHeldWelcome(wanted: boolean): boolean {
  const still = useReducedMotion()
  const hasChatModel = useModels().some((model) => model.kind === 'chat')
  // One boolean, so progress events don't render the chat screen again.
  const downloaded = useAppSelector((state) => {
    const recommended = coreApi.endpoints.getCatalog.select()(state).data?.recommended
    const item = coreApi.endpoints.listDownloads
      .select()(state)
      .data?.items.find((download) => download.id === recommended)
    return item?.state === 'downloading' || item?.state === 'verifying' || item?.state === 'done'
  })
  const [previous, setPrevious] = useState(wanted)
  const [held, setHeld] = useState(false)
  // Decided while rendering, so the chat page is never painted before the hold.
  if (wanted !== previous) {
    setPrevious(wanted)
    setHeld(!wanted && !still && hasChatModel && downloaded)
  }

  useEffect(() => {
    if (!held) return
    // A timer, not frames: those stop in a hidden window.
    const timer = setTimeout(() => setHeld(false), burstMs)
    return () => clearTimeout(timer)
  }, [held])

  return wanted || held
}
