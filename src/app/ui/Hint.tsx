import { Tooltip, TooltipContent, TooltipTrigger } from '@app/ui/tooltip'

let lastKey = ''
window.addEventListener('keydown', (event) => (lastKey = event.key), true)

/** The focus on a menu's button was given back by the menu that closed, not moved there. */
const givenBack = (trigger: Element | undefined): boolean =>
  trigger?.hasAttribute('aria-haspopup') === true && ['Escape', 'Enter', ' '].includes(lastKey)

const KEY_NAMES: Record<string, string> = {
  Control: 'Ctrl',
  ArrowLeft: '←',
  ArrowRight: '→',
  Escape: 'Esc',
  Comma: ','
}

/** The `aria-keyshortcuts` form ("Control+B") as people read it ("Ctrl+B"). */
// The PR file puts it here beside Hint; a pure function does not break Fast Refresh in practice.
// eslint-disable-next-line react-refresh/only-export-components
export function shortcutLabel(keys: string): string {
  return keys
    .split('+')
    .map((key) => KEY_NAMES[key] ?? key)
    .join('+')
}

/**
 * A styled tooltip on one trigger, on hover and when the keyboard moves the focus to it. `label` null keeps the root
 * mounted but shows nothing, so the child is not remounted (and does not lose focus) when a reason appears or goes.
 * `describe` also sets the label as the trigger's description, for tooltips that say more than the name.
 */
export function Hint({
  label,
  shortcut,
  describe = false,
  stayOnClick = false,
  side = 'top',
  children
}: {
  label: string | null
  shortcut?: string
  describe?: boolean
  stayOnClick?: boolean
  side?: 'top' | 'bottom' | 'left' | 'right'
  children: React.ReactElement
}): React.JSX.Element {
  return (
    // Not hoverable: a hint sits over the text above its button, so it closes as soon as the pointer leaves the
    // button, and the shared delay's instant phase ends with it.
    <Tooltip
      disabled={label === null}
      disableHoverablePopup
      onOpenChange={(open, details) => {
        // Nobody asked for it then, and over a web page in the side panel it would push the page under the app.
        if (open && details.reason === 'trigger-focus' && givenBack(details.trigger)) details.cancel()
      }}
    >
      <TooltipTrigger
        render={children}
        closeOnClick={!stayOnClick}
        aria-description={describe && label !== null ? label : undefined}
      />
      <TooltipContent side={side} sideOffset={6} data-hint="">
        {label}
        {shortcut ? <span className="ml-1.5 opacity-60">{shortcutLabel(shortcut)}</span> : null}
      </TooltipContent>
    </Tooltip>
  )
}
