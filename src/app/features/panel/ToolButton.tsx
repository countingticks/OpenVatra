import type { LucideIcon } from 'lucide-react'
import { Hint } from '@app/ui/Hint'

export function ToolButton({
  label,
  icon: Icon,
  disabled,
  onClick
}: {
  label: string
  icon: LucideIcon
  disabled?: boolean
  onClick(): void
}): React.JSX.Element {
  return (
    <Hint label={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        // Not `disabled`: the focus would be lost when the last step is reached.
        aria-disabled={disabled}
        onClick={() => {
          if (!disabled) onClick()
        }}
        className="grid size-7 shrink-0 place-items-center rounded-lg outline-hidden hover:bg-foreground/10 focus-visible:bg-focus-fill aria-disabled:opacity-50"
      >
        <Icon aria-hidden className="size-4" />
      </button>
    </Hint>
  )
}
