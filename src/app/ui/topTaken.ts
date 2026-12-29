// What lies where the messages (MessageRegion) usually stand: a dialog, or the find bar. Each says so itself while it is
// on screen, so the messages needn't ask the page.
import { useSyncExternalStore } from 'react'

type Kind = 'dialog' | 'find'

const counts: Record<Kind, number> = { dialog: 0, find: 0 }
const listeners = new Set<() => void>()

/** Takes the place until the returned function is called. */
export function takeTop(kind: Kind): () => void {
  const add = (step: 1 | -1): void => {
    counts[kind] += step
    listeners.forEach((listener) => listener())
  }
  add(1)
  let released = false
  return () => {
    if (released) return
    released = true
    add(-1)
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useTopTaken(): { dialog: boolean; find: boolean } {
  const dialog = useSyncExternalStore(subscribe, () => counts.dialog > 0)
  const find = useSyncExternalStore(subscribe, () => counts.find > 0)
  return { dialog, find }
}
