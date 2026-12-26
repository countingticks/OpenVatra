import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { Button } from '@app/ui/button'
import { TitleRow } from './TitleRow'

/** The open chat's title row. */
export function ChatTitle({
  panel,
  title,
  project,
  onUnarchive
}: {
  /** The chat's id or newChatKey: whose side panel is beside it. */
  panel: string
  /** Null on a new chat: the greeting is the page's h1, so the row stays empty. */
  title: string | null
  /** The project the chat is in, or a new chat will be in; named before the title. */
  project?: { id: string; name: string }
  /** Set while the chat is archived: takes it out of the archive. */
  onUnarchive?(): void
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  return (
    <TitleRow panel={panel}>
      {project && (
        <>
          {/* The row is part of the title bar's drag region, where Windows would take the click. */}
          <button
            type="button"
            aria-label={`Project ${project.name}`}
            title={project.name}
            onClick={() => dispatch(navigated({ tab: 'chat', projectId: project.id }))}
            className="-ml-1.5 max-w-[45%] min-w-0 truncate rounded-sm px-1.5 py-0.5 text-sm text-muted-foreground outline-hidden hover:bg-accent hover:text-foreground focus-visible:bg-focus-fill focus-visible:text-foreground [-webkit-app-region:no-drag]"
          >
            {project.name}
          </button>
          {title !== null && (
            <span aria-hidden className="mx-1.5 shrink-0 text-sm text-muted-foreground">
              /
            </span>
          )}
        </>
      )}
      {title !== null && <h1 className="min-w-20 truncate text-sm font-medium">{title}</h1>}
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
