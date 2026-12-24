// Whether something the app draws itself (Ember, dragged away) may lie over the side panel. Kept here, below the features:
// the chat says so and the side panel reads it, and neither imports the other for it.
import { useSyncExternalStore } from 'react'

let over = false
const listeners = new Set<() => void>()

export function setOverPanel(next: boolean): void {
  if (over === next) return
  over = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useOverPanel(): boolean {
  return useSyncExternalStore(subscribe, () => over)
}
