import { AppMenu } from './AppMenu'
import { HistoryButtons } from './HistoryButtons'
import { SidePanelButtons } from './SidePanelButtons'
import { WindowControls } from './WindowControls'
import { DownloadRing } from '@app/features/models'
import { useAppSelector } from '@app/store/hooks'
import { selectSidebarOpen } from '@app/store/uiSlice'
import type { FloatingSidebar } from './useFloatingSidebar'
import { sidebarId, sidebarShortcut } from './shortcuts'
import { Hint } from '@app/ui/Hint'
import { iconButton } from '@app/ui/iconButton'
import { PanelIcon } from '@app/ui/PanelIcon'

interface TitleBarProps {
  /** Lets the app move focus to the toggle when Ctrl+B hides the sidebar that had it. */
  toggleRef?: React.Ref<HTMLButtonElement>
  sidebar: FloatingSidebar
  /** Whose side panel the button is for; null: there is none. */
  panelChat: string | null
  /** The side panel's button, which gets the focus when the panel closes. */
  panelToggleRef: React.Ref<HTMLButtonElement>
  /** The width the sidebar is shown at. */
  sidebarWidth: number
}

/**
 * The app's own title bar (the native one is hidden). "Fused": no background, laid over the top of the sidebar and
 * the content so each shows through. The empty space drags the window (and double-click maximizes, natively);
 * every control opts out of dragging, or it couldn't be clicked. Only its controls take the mouse: the side panel's
 * tabs lie under it, on the same row.
 */
export function TitleBar({
  toggleRef,
  sidebar,
  panelChat,
  panelToggleRef,
  sidebarWidth
}: TitleBarProps): React.JSX.Element {
  const sidebarOpen = useAppSelector(selectSidebarOpen)

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-10 items-center gap-0.5 pl-1.5 [-webkit-app-region:drag] *:pointer-events-auto">
      {/* Windows takes the mouse over a drag region and tells the page it left; this strip keeps the way from the
          button into the floating panel unbroken. Under the buttons (-z-10), or it would take their clicks. */}
      {sidebar.state === 'floating' && (
        <div
          aria-hidden
          style={{ width: sidebarWidth }}
          className="absolute inset-y-0 left-0 -z-10 [-webkit-app-region:no-drag]"
        />
      )}
      <AppMenu />
      <Hint
        label={sidebar.state === 'floating' ? null : `${sidebarOpen ? 'Close' : 'Open'} sidebar`}
        shortcut={sidebarShortcut}
        side="bottom"
      >
        <button
          ref={toggleRef}
          type="button"
          aria-label="Sidebar"
          aria-expanded={sidebarOpen}
          aria-controls={sidebarId}
          aria-keyshortcuts={sidebarShortcut}
          onClick={sidebar.onClick}
          onMouseEnter={sidebar.onMouseEnter}
          onMouseLeave={sidebar.onMouseLeave}
          className={iconButton}
        >
          <PanelIcon side="left" className="size-[18px]" />
        </button>
      </Hint>
      <HistoryButtons />
      <DownloadRing />
      <div className="ml-auto flex items-center gap-0.5">
        {panelChat !== null && <SidePanelButtons chat={panelChat} toggleRef={panelToggleRef} />}
        <WindowControls />
      </div>
    </header>
  )
}
