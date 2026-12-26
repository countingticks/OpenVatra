import { useId } from 'react'
import { ChevronRight } from 'lucide-react'
import type { ProjectItem } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { sidebarCurrent } from '@app/ui/sidebarStyles'

/** One project in the sidebar, drawn as a chat with branches: the name opens its page, the chevron lists its chats. */
export function ProjectRow({
  project,
  current,
  expanded,
  onToggle,
  children
}: {
  project: ProjectItem
  /** Its page is open. */
  current: boolean
  /** Whether its chats are listed; undefined when it has none to show (no chevron). */
  expanded?: boolean
  onToggle(): void
  /** The rows under it; also while folded, when the open chat is one of them. */
  children?: React.ReactNode
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const chatsId = useId()
  const { id, name } = project
  return (
    <li>
      <div className="group relative flex">
        <button
          type="button"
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
      </div>
      {children && (
        <ul id={chatsId} aria-label={name} className="mt-0.5 flex flex-col gap-0.5">
          {children}
        </ul>
      )}
    </li>
  )
}
