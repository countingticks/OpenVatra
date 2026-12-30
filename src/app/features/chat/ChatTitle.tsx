import { Button } from '@app/ui/button'
import { TitleRow } from './TitleRow'

/** The open chat's title row. */
export function ChatTitle({
  panel,
  title,
  toggle,
  onUnarchive
}: {
  /** The chat's id or newChatKey: whose side panel is beside it. */
  panel: string
  /** Null on a new chat: the greeting is the page's h1, so the row stays empty. */
  title: string | null
  /** The button that makes a new chat temporary, at the row's right end. */
  toggle?: React.ReactNode
  /** Set while the chat is archived: takes it out of the archive. */
  onUnarchive?(): void
}): React.JSX.Element {
  return (
    <TitleRow panel={panel} endsInButton={toggle !== undefined}>
      {title !== null && <h1 className="min-w-20 fade-cut text-sm font-medium">{title}</h1>}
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
      {toggle}
    </TitleRow>
  )
}
