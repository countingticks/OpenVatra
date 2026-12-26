import { useEffect, useId, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { ProjectItem } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { sidebarCurrent } from '@app/ui/sidebarStyles'
import { ProjectMenu } from './ProjectMenu'
import { ProjectNameField } from './ProjectNameField'

/** One project in the sidebar, drawn as a chat with branches: the name opens its page, the chevron lists its chats. */
export function ProjectRow({
  project,
  current,
  expanded,
  onToggle,
  onDelete,
  children
}: {
  project: ProjectItem
  /** Its page is open. */
  current: boolean
  /** Whether its chats are listed; undefined when it has none to show (no chevron). */
  expanded?: boolean
  onToggle(): void
  /** Asks to delete the project. */
  onDelete(): void
  /** The rows under it; also while folded, when the open chat is one of them. */
  children?: React.ReactNode
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const chatsId = useId()
  const { id, name } = project
  const [editing, setEditing] = useState(false)
  const row = useRef<HTMLButtonElement>(null)
  // The rename ended by Enter or Esc rather than by leaving the field: focus goes back to the row.
  const refocus = useRef(false)

  useEffect(() => {
    if (editing || !refocus.current) return
    refocus.current = false
    row.current?.focus()
  }, [editing])

  const content = (
    <>
      <button
        ref={row}
        type="button"
        data-project-row={id}
        title={name}
        aria-current={current ? 'page' : undefined}
        onClick={() => dispatch(navigated({ tab: 'chat', projectId: id }))}
        className={cn(
          'flex w-full min-w-0 items-center rounded-sm py-1.5 pr-8 pl-6 text-left text-[13px] focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden',
          current
            ? sidebarCurrent
            : 'text-muted-foreground group-hover:bg-sidebar-accent/60 group-hover:text-sidebar-foreground'
        )}
      >
        <span className="min-w-0 truncate">{name}</span>
      </button>
      {expanded !== undefined && (
        <button
          type="button"
          aria-label={`Chats of ${name}`}
          aria-expanded={expanded}
          aria-controls={children ? chatsId : undefined}
          onClick={onToggle}
          className="absolute top-1/2 left-1 grid size-4 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground hover:text-sidebar-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden"
        >
          <ChevronRight
            aria-hidden
            className={cn('size-3 transition-transform duration-[160ms]', expanded && 'rotate-90')}
          />
        </button>
      )}
    </>
  )

  return (
    <li>
      {editing ? (
        <div className="flex">
          <ProjectNameField
            project={project}
            onDone={(viaKey) => {
              refocus.current = viaKey
              setEditing(false)
            }}
            className="w-full rounded-sm bg-background py-1.5 pr-2.5 pl-6 text-[13px] text-foreground ring-2 ring-sidebar-ring outline-none"
          />
        </div>
      ) : (
        <ProjectMenu
          project={project}
          onRename={() => setEditing(true)}
          onDelete={onDelete}
          triggerClassName="absolute top-1/2 right-1 -translate-y-1/2 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-sidebar-accent hover:text-sidebar-foreground data-popup-open:opacity-100"
        >
          {content}
        </ProjectMenu>
      )}
      {children && (
        <ul id={chatsId} aria-label={name} className="mt-0.5 flex flex-col gap-0.5">
          {children}
        </ul>
      )}
    </li>
  )
}
