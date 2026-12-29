import { memo, useId } from 'react'
import type { ChatItem, ProjectItem } from '@app/core/generated'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { Button } from '@app/ui/button'
import {
  hidesAnswer,
  holdsChat,
  maxBranchDepth,
  type ChatNode,
  type SidebarGroup,
  type SortKey
} from './chatGroups'
import { ChatRow } from './ChatRow'
import { GroupHeading } from './GroupHeading'
import { ShowMore } from './ShowMore'

/** What a group asks of the list. The same functions at every render, so that a group is drawn only when it changes. */
export interface GroupActions {
  toggle(id: string): void
  toggleBranches(id: string): void
  sort(id: string, key: SortKey): void
  showMore(group: SidebarGroup, limit: number, button: HTMLElement): void
  showFewer(id: string, button: HTMLElement): void
  stepProject(id: string, by: -1 | 1): void
  /** Drops the user's own order; the project they asked it from stays in sight. */
  orderByActivity(id: string): void
  askDelete(project: ProjectItem): void
  move(id: string | null, alone?: boolean): void
  unfold(projectId: string): void
  newProject(chat: ChatItem): void
  /** The tree that has the focus, or something open; null for a part of the group's own. */
  use(tree: string | null): void
}

/** One group of the sidebar: its heading and, unfolded, its chats. */
export const ChatGroup = memo(function ChatGroup({
  group,
  folded,
  collapsed,
  sort,
  limitAtFirst,
  limit,
  openChat,
  inUse,
  first,
  last,
  ordered,
  page,
  message,
  onRetry,
  on
}: {
  group: SidebarGroup
  folded: boolean
  /** The chats whose branches are folded. */
  collapsed: readonly string[]
  sort: SortKey
  /** How many trees it shows before any Show more. */
  limitAtFirst: number
  /** How many trees it shows now. */
  limit: number
  /** The open chat, when it is in this group. */
  openChat: string | undefined
  /** The tree in use, when it is in this group: it stays drawn beyond the limit. */
  inUse: string | null
  /** The first and the last of the projects. */
  first: boolean
  last: boolean
  /** The projects stand in the user's own order. */
  ordered: boolean
  /** The page of its project is open. */
  page: boolean
  /** Said in place of its chats. */
  message?: string
  /** Asks for the chats again, when the message says they couldn't be loaded. */
  onRetry?: () => void
  on: GroupActions
}): React.JSX.Element {
  const listId = useId()
  const dispatch = useAppDispatch()
  const { id, project } = group
  // A folded group keeps only the path from a source to the open chat; an open one its first trees, and the open
  // chat's further down.
  const rows = group.families.filter(
    (node, i) => (!folded && i < limit) || holdsChat(node, openChat) || (!folded && node.chat.id === inUse)
  )
  const hasMore = !folded && rows.length < group.families.length
  const hasFewer = !folded && !hasMore && limit > limitAtFirst && group.families.length > limitAtFirst
  const filed = id === 'pinned' || id === 'archived'

  // pathOnly: show only the branches that lead to the open chat (a folded group, or under a collapsed chat).
  function renderNode(node: ChatNode, depth: number, pathOnly: boolean): React.JSX.Element {
    const { chat } = node
    const isCollapsed = collapsed.includes(chat.id)
    const only = pathOnly || isCollapsed
    const shown = only ? node.branches.filter((branch) => holdsChat(branch, openChat)) : node.branches
    return (
      <ChatRow
        key={chat.id}
        chat={chat}
        current={chat.id === openChat}
        depth={Math.min(depth, maxBranchDepth)}
        expanded={node.branches.length > 0 ? !isCollapsed : undefined}
        onToggleBranches={() => on.toggleBranches(chat.id)}
        onMove={on.move}
        onUnfold={on.unfold}
        onNewProject={on.newProject}
        onInUse={depth === 0 ? () => on.use(chat.id) : undefined}
        branches={
          shown.length > 0 ? shown.map((branch) => renderNode(branch, depth + 1, pathOnly)) : undefined
        }
      />
    )
  }

  return (
    <li
      data-group={id}
      onFocusCapture={({ target }) => {
        // On something of the group's own. A row names its tree itself.
        if (target.closest('[data-heading], [data-more]')) on.use(null)
      }}
    >
      <GroupHeading
        group={group}
        folded={folded}
        answering={folded && hidesAnswer(group, openChat)}
        page={page}
        controls={rows.length > 0 ? listId : undefined}
        sort={sort}
        onSort={(key) => on.sort(id, key)}
        onToggle={group.families.length > 0 ? () => on.toggle(id) : undefined}
        onNewChat={
          filed
            ? undefined
            : () =>
                dispatch(
                  navigated(project ? { tab: 'chat', projectId: project.id, newChat: true } : { tab: 'chat' })
                )
        }
        moves={
          project && {
            up: first ? undefined : () => on.stepProject(id, -1),
            down: last ? undefined : () => on.stepProject(id, 1),
            byActivity: ordered ? () => on.orderByActivity(id) : undefined
          }
        }
        onDelete={project ? () => on.askDelete(project) : undefined}
      />
      {message !== undefined && (
        <div data-slide="message" className="px-2.5 py-1.5 text-[13px] text-muted-foreground">
          <p>{message}</p>
          {onRetry && (
            <Button
              variant="outline"
              size="xs"
              aria-label="Try again: chats"
              className="mt-1.5"
              onClick={() => onRetry()}
            >
              Try again
            </Button>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <ul id={listId} aria-label={group.label} className="flex flex-col gap-0.5">
          {rows.map((node) => renderNode(node, 0, folded))}
          {hasMore && (
            <ShowMore
              key="more"
              group={id}
              label={`Show more chats of ${group.label}`}
              onPress={(button) => on.showMore(group, limit, button)}
            >
              Show more
            </ShowMore>
          )}
          {hasFewer && (
            <ShowMore key="more" group={id} onPress={(button) => on.showFewer(id, button)}>
              Show fewer
            </ShowMore>
          )}
        </ul>
      )}
    </li>
  )
})
