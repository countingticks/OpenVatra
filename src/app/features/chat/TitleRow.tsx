import { cn } from '@app/lib/utils'
import { selectChatPanel } from '@app/features/panel'
import { useAppSelector } from '@app/store/hooks'
import { selectSidebarOpen } from '@app/store/uiSlice'

/**
 * The row at the top of a chat or a project's page, between the title bar's buttons: its sides ease with the sidebar and the side
 * panel. A component of its own, so that a slide doesn't start with rendering the whole page again.
 */
export function TitleRow({
  panel,
  children
}: {
  /** The side panel's key for the page: whose panel is beside it. */
  panel: string
  children?: React.ReactNode
}): React.JSX.Element {
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const panelOpen = useAppSelector((state) => selectChatPanel(state, panel).open)
  return (
    // A div, not <header>: the title bar is the window's one banner landmark, and it keeps the drag region.
    <div
      data-sidebar={sidebarOpen ? 'open' : 'closed'}
      className={cn(
        '@container/title flex h-10 shrink-0 items-center pl-5 transition-[padding] duration-200 ease-[var(--panel-ease)] data-[sidebar=closed]:pl-[150px]',
        // The title bar's buttons on the right are over the side panel while it is open.
        panelOpen ? 'pr-5' : 'pr-44'
      )}
    >
      {children}
    </div>
  )
}
