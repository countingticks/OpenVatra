import { useSyncExternalStore } from 'react'

function onWindowResize(onChange: () => void): () => void {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/** What `select` makes of the window's width; a render only when that changes. */
export function useWindowWidth<T extends number | boolean>(select: (width: number) => T): T {
  return useSyncExternalStore(onWindowResize, () => select(window.innerWidth))
}
