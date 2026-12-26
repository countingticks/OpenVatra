import { Button } from '@app/ui/button'
import { TitleRow } from './TitleRow'

/** The open chat's title row. */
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
  return (
    <TitleRow panel={panel}>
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
    </TitleRow>
  )
}
