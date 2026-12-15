import { useCallback, useEffect, useState } from 'react'
import { answerEnd, type RunView } from '@app/features/runs'

export interface AnswerEnd {
  /** The last answer failed and nothing happened since. */
  failed: boolean
  /** Goes up by one with each answer that finished well. */
  done: number
  /** Forgets the failure. */
  calm(): void
}

/** How the answers of the open chat end, as Ember shows it. A failure belongs to the chat where it happened. */
export function useAnswerEnd(chatId: string | undefined, view: RunView | null): AnswerEnd {
  const [seen, setSeen] = useState({ chatId, view })
  const [end, setEnd] = useState({ failed: false, done: 0 })

  // Derived while rendering: each new view is compared with the last one of the same chat, before anything paints.
  if (seen.chatId !== chatId) {
    setSeen({ chatId, view })
    setEnd({ failed: false, done: end.done })
  } else if (seen.view !== view) {
    setSeen({ chatId, view })
    const ended = answerEnd(seen.view, view)
    const answering = view?.entries.some((entry) => entry.kind === 'live') ?? false
    if (ended === 'failed') setEnd({ failed: !answering, done: end.done })
    else if (ended === 'done') setEnd({ failed: false, done: end.done + 1 })
    else if (end.failed && answering) setEnd({ failed: false, done: end.done })
  }

  const calm = useCallback((): void => setEnd((now) => (now.failed ? { ...now, failed: false } : now)), [])
  useEffect(() => {
    if (!end.failed) return
    window.addEventListener('input', calm)
    return () => window.removeEventListener('input', calm)
  }, [end.failed, calm])

  return { failed: end.failed, done: end.done, calm }
}
