import { useEffect, useState } from 'react'
import type { LiveAnswer } from './runView'

/** How long a prompt reads before it shows: a cached or short prompt finishes first and never flashes it. */
const SHOW_AFTER_MS = 1000

/** The share of a long prompt read so far, 0–1; null without one and during its first second. */
export function useReading(progress: LiveAnswer['progress']): number | null {
  const since = progress?.since
  // The `since` the line is already due for; a new one starts waiting again.
  const [dueFor, setDueFor] = useState<number | undefined>(() =>
    since !== undefined && Date.now() - since >= SHOW_AFTER_MS ? since : undefined
  )
  const due = since !== undefined && dueFor === since
  useEffect(() => {
    if (since === undefined || due) return
    const timer = setTimeout(() => setDueFor(since), Math.max(0, SHOW_AFTER_MS - (Date.now() - since)))
    return () => clearTimeout(timer)
  }, [due, since])
  if (!progress || !due) return null
  return Math.min(1, progress.processed / progress.total)
}
