import { useEffect, useMemo, useState } from 'react'
import type { TranscriptEntry } from './runView'
import { useStill } from './useEvenText'

/** How long a finished answer stays live: 300 ms for the rest of its text, 450 ms for the last fade. */
export const settleMs = 750

type LiveEntry = Extract<TranscriptEntry, { kind: 'live' }>

interface Held {
  live: LiveEntry
  /** The finished answer's key. */
  answer: string
}

/** The answer that took the place of a live entry between two views, if it ended well. */
function justFinished(before: TranscriptEntry[], after: TranscriptEntry[]): Held | null {
  for (const live of before) {
    if (live.kind !== 'live' || after.some((entry) => entry.key === live.key)) continue
    const answer = after.findLast((entry) => entry.kind === 'answer' && entry.runId === live.runId)
    if (answer?.kind !== 'answer' || answer.partial || answer.failed) continue
    if (!before.some((entry) => entry.key === answer.key)) return { live, answer: answer.key }
  }
  return null
}

/** The entries, with an answer that just finished shown as its live entry for `settleMs` more. */
export function useHeldAnswer(entries: TranscriptEntry[]): TranscriptEntry[] {
  const still = useStill()
  const [previous, setPrevious] = useState(entries)
  const [held, setHeld] = useState<Held | null>(null)
  // Set while rendering, so the finished answer is never painted before it is held.
  if (entries !== previous) {
    setPrevious(entries)
    const finished = still ? null : justFinished(previous, entries)
    if (finished !== null) setHeld(finished)
  }

  useEffect(() => {
    if (held === null) return
    // A timer, not frames: those stop in a hidden window.
    const timer = setTimeout(() => setHeld(null), settleMs)
    return () => clearTimeout(timer)
  }, [held])

  return useMemo(() => {
    if (held === null) return entries
    // The run went on to its next input: its live entry has the same key.
    if (entries.some((entry) => entry.key === held.live.key)) return entries
    return entries.map((entry) =>
      entry.kind === 'answer' && entry.key === held.answer && !entry.failed
        ? { ...held.live, final: entry }
        : entry
    )
  }, [entries, held])
}
