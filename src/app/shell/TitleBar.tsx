import { ArrowLeft, ArrowRight } from 'lucide-react'
import { AppMenu } from './AppMenu'
import { SidePanelButtons } from './SidePanelButtons'
import { WindowControls } from './WindowControls'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import {
  selectCanGoBack,
  selectCanGoForward,
  selectSidebarOpen,
  wentBack,
  wentForward
} from '@app/store/uiSlice'
import type { FloatingSidebar } from './useFloatingSidebar'
import { sidebarId, sidebarShortcut } from './tabs'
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
  panelToggleRef
}: TitleBarProps): React.JSX.Element {
  const dispatch = useAppDispatch()
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const canGoBack = useAppSelector(selectCanGoBack)
  const canGoForward = useAppSelector(selectCanGoForward)

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-10 items-center gap-0.5 pl-1.5 [-webkit-app-region:drag] *:pointer-events-auto">
      {/* Windows takes the mouse over a drag region and tells the page it left; this strip keeps the way from the
          button into the floating panel unbroken. Under the buttons (-z-10), or it would take their clicks. */}
      {sidebar.state === 'floating' && (
        <div aria-hidden className="absolute inset-y-0 left-0 -z-10 w-56 [-webkit-app-region:no-drag]" />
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
      {/* Dimmed (disabled) when there's nowhere to go; a disabled button gets no pointer events, so no hint. */}
      <Hint label="Back" shortcut="Alt+ArrowLeft" side="bottom">
        <button
          type="button"
          aria-label="Back"
          aria-keyshortcuts="Alt+ArrowLeft"
          disabled={!canGoBack}
          onClick={() => dispatch(wentBack())}
          className={iconButton}
        >
          <ArrowLeft aria-hidden className="size-[18px]" />
        </button>
      </Hint>
      <Hint label="Forward" shortcut="Alt+ArrowRight" side="bottom">
        <button
          type="button"
          aria-label="Forward"
          aria-keyshortcuts="Alt+ArrowRight"
          disabled={!canGoForward}
          onClick={() => dispatch(wentForward())}
          className={iconButton}
        >
          <ArrowRight aria-hidden className="size-[18px]" />
        </button>
      </Hint>
      <div className="ml-auto flex items-center gap-0.5">
        {panelChat !== null && <SidePanelButtons chat={panelChat} toggleRef={panelToggleRef} />}
        <WindowControls />
      </div>
    </header>
  )
}
