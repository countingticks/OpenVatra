import { cn } from '@app/lib/utils'
import { useDownloadsRunning } from '@app/features/models'
import { selectChatPanel } from '@app/features/panel'
import { useAppSelector } from '@app/store/hooks'
import { selectSidebarOpen } from '@app/store/uiSlice'

/**
 * The row at the top of a chat or a project's page, between the title bar's buttons: its sides follow the sidebar and the
 * side panel. A component of its own, so that opening or closing one doesn't render the whole page again.
 */
export function TitleRow({
  panel,
  endsInButton = false,
  children
}: {
  /** The side panel's key for the page: whose panel is beside it. */
  panel: string
  /** Its last child is an icon button, at the row's right end. */
  endsInButton?: boolean
  children?: React.ReactNode
}): React.JSX.Element {
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const panelOpen = useAppSelector((state) => selectChatPanel(state, panel).open)
  const ring = useDownloadsRunning()
  return (
    // A div, not <header>: the title bar is the window's one banner landmark, and it keeps the drag region.
    <div
      data-sidebar={sidebarOpen ? 'open' : 'closed'}
      // With the sidebar closed, the download ring is one more button on the left.
      data-beside-ring={(ring && !sidebarOpen) || undefined}
      className={cn(
        '@container/title flex h-10 shrink-0 items-center pl-5 data-[sidebar=closed]:pl-[150px] data-[sidebar=closed]:data-beside-ring:pl-[196px]',
        // Without Back and Forward.
        'max-[624px]:data-[sidebar=closed]:pl-[82px] max-[624px]:data-[sidebar=closed]:data-beside-ring:pl-[128px]',
        // The title bar's buttons on the right are over the side panel while it is open. A button here can stay filled, so
        // it keeps 4px to its neighbour or the panel's edge, as it has above it: fills that touch read as one.
        panelOpen ? (endsInButton ? 'pr-1' : 'pr-5') : 'pr-44'
      )}
    >
      {children}
    </div>
  )
}
