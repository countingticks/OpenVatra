import { useLayoutEffect, useRef } from 'react'
import { Button } from '@app/ui/button'

/** The question before a prompt's file goes to the Recycle Bin. */
export function DeletePrompt({
  name,
  persona,
  deleting,
  onDelete,
  onKeep
}: {
  name: string
  persona: boolean
  deleting: boolean
  onDelete(): void
  onKeep(): void
}): React.JSX.Element {
  const keep = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => keep.current?.focus({ preventScroll: true }), [])

  return (
    <div
      role="alert"
      className="flex items-center gap-2 rounded-[10px] border border-border p-3 text-[13px] select-none"
    >
      <p className="min-w-0 flex-1 wrap-anywhere">
        Move “{name}” to the Recycle Bin?{persona && ' Chats that use it go on without it.'}
      </p>
      <Button ref={keep} variant="outline" size="sm" disabled={deleting} onClick={onKeep}>
        Keep
      </Button>
      <Button variant="destructive" size="sm" disabled={deleting} onClick={onDelete}>
        Move to Recycle Bin
      </Button>
    </div>
  )
}
