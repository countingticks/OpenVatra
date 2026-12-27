import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { cn } from '@app/lib/utils'
import { Hint } from '@app/ui/Hint'
import { sidebarIconButton } from '@app/ui/sidebarStyles'
import type { SidebarGroup, SortKey } from './chatGroups'
import { GroupMenu, type ProjectMoves } from './GroupMenu'
import { ProjectNameField } from './ProjectNameField'

const nameClass = 'flex h-7 min-w-0 flex-1 items-center gap-1.5 pr-1.5 pl-2.5 text-[13px] font-medium'

/** A group's heading: its name, which folds it, then its buttons; a project's is renamed in place. */
export function GroupHeading({
  group,
  folded,
  answering,
  page,
  controls,
  sort,
  onSort,
  onToggle,
  onNewChat,
  moves,
  onDelete
}: {
  group: SidebarGroup
  folded: boolean
  /** A chat that isn't drawn is answering. */
  answering: boolean
  /** The page of its project is open. */
  page: boolean
  /** id of the group's list while it is drawn. */
  controls?: string
  /** What the group's chats are ordered by. */
  sort: SortKey
  onSort(key: SortKey): void
  /** Left out for a group without chats, which has nothing to fold. */
  onToggle?(): void
  onNewChat?(): void
  /** Given for a project's group. */
  moves?: ProjectMoves
  /** Asks to delete the group's project. */
  onDelete?(): void
}): React.JSX.Element {
  const { id, label, project } = group
  const [editing, setEditing] = useState(false)
  const heading = useRef<HTMLDivElement>(null)
  // The rename ended by Enter or Esc rather than by leaving the field: focus goes back to the menu button.
  const refocus = useRef(false)

  useEffect(() => {
    if (editing || !refocus.current) return
    refocus.current = false
    heading.current?.querySelector<HTMLElement>('[data-actions]')?.focus()
  }, [editing])

  if (editing && project) {
    return (
      <div data-slide={`heading ${id}`} className="mb-0.5 flex h-7">
        <ProjectNameField
          project={project}
          onDone={(viaKey) => {
            refocus.current = viaKey
            setEditing(false)
          }}
          className="h-7 w-full rounded-sm bg-background px-2.5 text-[13px] text-foreground ring-2 ring-sidebar-ring outline-none"
        />
      </div>
    )
  }

  const current = page ? 'page' : undefined
  const newChatName = project ? `New chat in ${label}` : 'New chat'
  const tone = page ? '' : 'text-muted-foreground'
  const content = (
    <>
      {onToggle ? (
        <h2 className="flex min-w-0 flex-1">
          <button
            type="button"
            title={label}
            aria-current={current}
            aria-expanded={!folded}
            aria-controls={controls}
            onClick={onToggle}
            className={cn(
              nameClass,
              tone,
              'text-left focus-visible:text-foreground focus-visible:outline-hidden',
              !page && 'hover:text-sidebar-foreground'
            )}
          >
            <span className="min-w-0 fade-cut">{label}</span>
            <ChevronRight
              aria-hidden
              className={cn('size-3 shrink-0 transition-transform duration-[160ms]', !folded && 'rotate-90')}
            />
            {answering && (
              <>
                {/* Keeps "answering" a separate word in the button's name. */}{' '}
                <span className="ml-auto grid size-3 shrink-0 place-items-center">
                  <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-primary" />
                  <span className="sr-only">answering</span>
                </span>
              </>
            )}
          </button>
        </h2>
      ) : (
        <h2 className={cn(nameClass, tone)}>
          <span title={label} aria-current={current} className="min-w-0 fade-cut">
            {label}
          </span>
        </h2>
      )}
      {onNewChat && (
        <Hint label={newChatName}>
          <button
            type="button"
            aria-label={newChatName}
            onClick={onNewChat}
            className={cn(sidebarIconButton, 'shrink-0')}
          >
            <Plus aria-hidden className="size-3.5" />
          </button>
        </Hint>
      )}
    </>
  )

  return (
    <div
      ref={heading}
      data-heading={id}
      data-slide={`heading ${id}`}
      className={cn(
        // The name's focus fills the whole row, under the buttons too, as a chat's.
        'mb-0.5 flex h-7 items-center rounded-sm pr-1 has-[h2>button:focus-visible]:bg-focus-fill',
        page && 'bg-sidebar-accent text-sidebar-accent-foreground'
      )}
    >
      <GroupMenu
        group={group}
        sort={sort}
        onSort={onSort}
        moves={moves}
        onRename={project ? () => setEditing(true) : undefined}
        onDelete={onDelete}
      >
        {content}
      </GroupMenu>
    </div>
  )
}
