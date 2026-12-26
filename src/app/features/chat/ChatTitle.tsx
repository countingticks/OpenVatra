import { cn } from '@app/lib/utils'
import { selectChatPanel } from '@app/features/panel'
import { useAppSelector } from '@app/store/hooks'
import { selectSidebarOpen } from '@app/store/uiSlice'
import { Button } from '@app/ui/button'

/**
 * The row at the top of the chat, between the title bar's buttons. Its sides ease with the sidebar and the side panel. A
 * component of its own, so that a slide doesn't start with rendering the whole chat again.
 */
export function ChatTitle({
  panel,
  title,
  onUnarchive
}: {
  /** The chat's id or newChatKey: whose side panel is beside it. */
  panel: string
  /** Null on a new chat: the greeting is the page's h1, so the row stays empty. */
  title: string | null
  /** Set while the chat is archived: takes it out of the archive. */
  onUnarchive?(): void
}): React.JSX.Element {
  const sidebarOpen = useAppSelector(selectSidebarOpen)
  const panelOpen = useAppSelector((state) => selectChatPanel(state, panel).open)
  return (
    // A div, not <header>: the title bar is the window's one banner landmark, and it keeps the drag region.
    <div
      data-sidebar={sidebarOpen ? 'open' : 'closed'}
      className={cn(
        'flex h-10 shrink-0 items-center pl-5 transition-[padding] duration-200 ease-[var(--panel-ease)] data-[sidebar=closed]:pl-[150px]',
        // The title bar's buttons on the right are over the side panel while it is open.
        panelOpen ? 'pr-5' : 'pr-40'
      )}
    >
      {title !== null && <h1 className="min-w-0 truncate text-sm font-medium">{title}</h1>}
      {onUnarchive && (
        <>
          <span className="ml-2 shrink-0 text-xs text-muted-foreground">Archived</span>
          {/* The row is part of the title bar's drag region, where Windows would take the click. */}
          <Button
            variant="ghost"
            size="xs"
            className="ml-1 [-webkit-app-region:no-drag]"
            onClick={onUnarchive}
          >
            Unarchive
          </Button>
        </>
      )}
    </div>
  )
}
