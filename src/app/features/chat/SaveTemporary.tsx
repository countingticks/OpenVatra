import { useEffect, useRef } from 'react'
import { useUpdateChatMutation } from '@app/core/generated'
import { Button } from '@app/ui/button'
import { Hint } from '@app/ui/Hint'

const failed = "Couldn't save. Try again."

/** Save beside "Temporary chat" in the title row, and that it failed. */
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

  // The row is part of the title bar's drag region, where Windows would take the mouse from the button and the hint.
  return (
    <>
      <Button
        ref={button}
        variant="outline"
        size="xs"
        aria-label="Save this chat"
        disabled={isLoading}
        className="ml-2.5 shrink-0 [-webkit-app-region:no-drag]"
        onClick={save}
      >
        Save
      </Button>
      {isError && (
        <Hint label={failed} side="bottom">
          <p
            role="alert"
            className="ml-2 min-w-0 fade-cut text-xs text-destructive [-webkit-app-region:no-drag]"
          >
            {failed}
          </p>
        </Hint>
      )}
    </>
  )
}
