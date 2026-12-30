import { MessageCircleDashed } from 'lucide-react'
import { cn } from '@app/lib/utils'
import { Hint } from '@app/ui/Hint'
import { iconButton } from '@app/ui/iconButton'

/** Makes the empty new chat a temporary one, or an ordinary one again. */
export function TemporaryToggle({
  on,
  disabled,
  onChange
}: {
  on: boolean
  /** The first message is on its way: what it makes is decided. */
  disabled: boolean
  onChange(on: boolean): void
}): React.JSX.Element {
  return (
    <Hint label="Temporary chat" side="bottom">
      <button
        type="button"
        aria-label="Temporary chat"
        aria-pressed={on}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={cn(iconButton, 'ml-auto shrink-0', on && 'text-foreground')}
      >
        {/* On is a bolder icon: the fill would look like the mouse being on it. */}
        <MessageCircleDashed aria-hidden strokeWidth={on ? 3 : undefined} className="size-[18px]" />
      </button>
    </Hint>
  )
}
