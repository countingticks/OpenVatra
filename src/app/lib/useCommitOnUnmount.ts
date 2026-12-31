import { useCallback, useEffect, useRef } from 'react'

/**
 * For a field that is saved when it is left: a page left by the keyboard takes the field away without a blur, so what
 * isn't handed over yet goes to `commit` then. Returns the function that notes that text, `null` for none.
 */
export function useCommitOnUnmount(commit: (text: string) => void): (unsaved: string | null) => void {
  // Kept for the clean-up: what isn't handed over yet.
  const unsaved = useRef<string | null>(null)
  const latest = useRef(commit)
  useEffect(() => {
    latest.current = commit
  })
  useEffect(
    () => () => {
      if (unsaved.current !== null) latest.current(unsaved.current)
      unsaved.current = null
    },
    []
  )
  return useCallback((text: string | null) => {
    unsaved.current = text
  }, [])
}
