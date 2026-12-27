import { Button } from '@app/ui/button'
import { TemporaryNotice } from './TemporaryNotice'
import { TitleRow } from './TitleRow'

/** The open chat's title row. */
export function ChatTitle({
  panel,
  title,
  temporary,
  toggle,
  onUnarchive
}: {
  /** The chat's id or newChatKey: whose side panel is beside it. */
  panel: string
  /** Null on a new chat: the greeting is the page's h1, so the row stays empty. */
  title: string | null
  /** Set for a temporary chat, which says so in its title's place and can be saved. */
  temporary?: { chatId: string; onSaved(): void }
  /** The button that makes a new chat temporary, at the row's right end. */
  toggle?: React.ReactNode
  /** Set while the chat is archived: takes it out of the archive. */
  onUnarchive?(): void
}): React.JSX.Element {
  return (
    <TitleRow panel={panel}>
      {temporary ? (
        <>
          <h1 className="shrink-0 text-sm font-medium">Temporary chat</h1>
          <TemporaryNotice chatId={temporary.chatId} onSaved={temporary.onSaved} />
        </>
      ) : (
        title !== null && <h1 className="min-w-20 fade-cut text-sm font-medium">{title}</h1>
      )}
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
