import { Minus, Plus, type LucideIcon } from 'lucide-react'
import { DropdownMenuGroup, DropdownMenuItem } from '@app/ui/dropdown-menu'
import { zoomStepsOf, type PanelTab } from './panelSlice'

function ZoomButton({
  label,
  icon: Icon,
  disabled,
  onClick
}: {
  label: string
  icon: LucideIcon
  disabled: boolean
  onClick(): void
}): React.JSX.Element {
  return (
    <DropdownMenuItem
      aria-label={label}
      // Not `disabled`: at the last step the pointer and the focus stay on it.
      aria-disabled={disabled}
      closeOnClick={false}
      onClick={() => {
        if (!disabled) onClick()
      }}
      className="size-7 justify-center p-0 aria-disabled:opacity-50"
    >
      <Icon aria-hidden className="text-muted-foreground" />
    </DropdownMenuItem>
  )
}

/** The menu's row that zooms the tab. */
export function ZoomRow({ tab, onZoom }: { tab: PanelTab; onZoom(zoom: number): void }): React.JSX.Element {
  const { min, max, by } = zoomStepsOf(tab)
  return (
    <DropdownMenuGroup aria-label="Zoom" className="flex h-7 items-center pl-1.5 text-sm">
      <span className="mr-auto">Zoom</span>
      <ZoomButton
        label="Zoom out"
        icon={Minus}
        disabled={tab.zoom <= min}
        onClick={() => onZoom(tab.zoom - by)}
      />
      <span role="status" className="min-w-10 text-center text-muted-foreground tabular-nums">
        {Math.round(tab.zoom * 100)}%
      </span>
      <ZoomButton
        label="Zoom in"
        icon={Plus}
        disabled={tab.zoom >= max}
        onClick={() => onZoom(tab.zoom + by)}
      />
    </DropdownMenuGroup>
  )
}
