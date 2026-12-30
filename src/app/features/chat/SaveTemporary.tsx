import { useEffect, useRef } from 'react'
import { Bookmark } from 'lucide-react'
import { useUpdateChatMutation } from '@app/core/generated'
import { Hint } from '@app/ui/Hint'

const failed = "Couldn't save. Try again."

/** Save chat, beside the project under a temporary chat's message box, and that it failed. */
export function SaveTemporary({ chatId, onSaved }: { chatId: string; onSaved(): void }): React.JSX.Element {
  const [updateChat, { isLoading, isError }] = useUpdateChatMutation()
  const button = useRef<HTMLButtonElement>(null)

  // Save loses the focus as it is disabled. Unless something else took it meanwhile, it goes on from there.
  const hasFocus = (): boolean =>
    document.activeElement === document.body || document.activeElement === button.current

  useEffect(() => {
    if (isError && document.activeElement === document.body) button.current?.focus()
  }, [isError])

  function save(): void {
    updateChat({ id: chatId, body: { temporary: false } })
      .unwrap()
      .then(
        () => {
          if (hasFocus()) onSaved()
        },
        (error: unknown) => console.error('Could not save a temporary chat', error)
      )
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        disabled={isLoading}
        className="flex h-7 shrink-0 items-center gap-1.5 rounded-sm px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50"
        onClick={save}
      >
        <Bookmark aria-hidden className="size-3.5 shrink-0" />
        Save chat
      </button>
      {isError && (
        <Hint label={failed}>
          {/* Gives way long before the project does. */}
          <p role="alert" className="min-w-0 shrink-[999] fade-cut pl-2 text-xs text-destructive">
            {failed}
          </p>
        </Hint>
      )}
    </>
  )
}
