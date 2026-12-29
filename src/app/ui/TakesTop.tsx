import { useLayoutEffect } from 'react'
import { takeTop } from './topTaken'

/** Stands inside what takes the messages' place, for as long as that is on screen. */
export function TakesTop({ kind }: { kind: 'dialog' | 'find' }): null {
  useLayoutEffect(() => takeTop(kind), [kind])
  return null
}
