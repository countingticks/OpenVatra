import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FreshText } from '@app/ui/freshText'
import { useReducedMotion } from '@app/ui/useReducedMotion'
import { startPace, stepPace } from './evenPace'

interface EvenText {
  text: string
  fresh: readonly FreshText[]
}

const nothingFresh: readonly FreshText[] = []
const firstFrameMs = 16
/** Each step parses the end of the answer again, too much work for every frame of a fast screen. */
const stepMs = 31
/** How long the rest may take once no more comes: the longest step (a frame late) under 300 ms, so the last is within. */
const endMs = 300 - stepMs - firstFrameMs

const isHidden = (): boolean => document.visibilityState === 'hidden'

function onVisibility(onChange: () => void): () => void {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

/** Nothing should move: animations are off, or the window is hidden and gets no frames. */
export function useStill(): boolean {
  const reduced = useReducedMotion()
  const hidden = useSyncExternalStore(onVisibility, isHidden)
  return reduced || hidden
}

/**
 * The part of a growing text to show now, and which of it is fresh. `ended`: no more text comes. `whole`: the text there
 * at the first render is out at once, however short. Read once, when the hook mounts.
 */
export function useEvenText(text: string, ended: boolean, whole = false): EvenText {
  const still = useStill()
  // An answer opened in the middle is there from the first render, not a frame later.
  const [first] = useState(() =>
    whole ? { ...startPace, text, at: text.length, shown: text.length } : stepPace(startPace, text, 0, null)
  )
  const pace = useRef(first)
  const [out, setOut] = useState<EvenText>(() => ({ text: text.slice(0, first.shown), fresh: first.fresh }))
  if (still) {
    if (out.text !== text || out.fresh.length > 0) setOut({ text, fresh: nothingFresh })
  } else if (!text.startsWith(out.text)) {
    // Another text took its place: never show the old one until the next frame.
    setOut({ text: text.slice(0, out.text.length), fresh: nothingFresh })
  }

  const input = useRef({ text, ended })
  const frame = useRef<number | null>(null)

  useEffect(() => {
    input.current = { text, ended }
    if (still) {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
      pace.current = { ...startPace, text, at: text.length, shown: text.length }
      return
    }
    // A running loop reads the new input itself. Starting it again on each text could push its frame back for ever.
    if (frame.current !== null) return
    let before: number | null = null
    let left: number | null = null
    const step = (now: number): void => {
      const elapsed = before === null ? firstFrameMs : now - before
      if (before !== null && elapsed < stepMs) {
        frame.current = requestAnimationFrame(step)
        return
      }
      before = now
      const { text, ended } = input.current
      left = ended ? (left ?? endMs) : null
      const last = pace.current
      const next = stepPace(last, text, elapsed, left)
      if (left !== null) left -= elapsed
      pace.current = next
      if (next.shown !== last.shown) setOut({ text: text.slice(0, next.shown), fresh: next.fresh })
      const done = next.shown === text.length && next.fresh.length === 0
      frame.current = done ? null : requestAnimationFrame(step)
    }
    frame.current = requestAnimationFrame(step)
  }, [text, ended, still])

  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
    },
    []
  )

  return out
}
