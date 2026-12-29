import { Fragment, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { isCoreUnavailable } from '@app/core/baseQuery'
import {
  useListChatsQuery,
  useListProjectsQuery,
  useUpdateChatMutation,
  type ChatItem,
  type ProjectItem
} from '@app/core/generated'
import { useAppSelector } from '@app/store/hooks'
import { Button } from '@app/ui/button'
import { selectRoute } from '@app/store/uiSlice'
import { usePlatform } from '@app/platform/usePlatform'
import {
  holdsChat,
  parseIds,
  parseSorts,
  projectOrderKey,
  sidebarGroups,
  sortKeysOf,
  sortOf,
  type SidebarGroup,
  type SortKey,
  type StoredSorts
} from './chatGroups'
import { ChatGroup, type GroupActions } from './ChatGroup'
import { DeleteProjectDialog } from './DeleteProjectDialog'
import { NewProjectDialog } from './NewProjectDialog'
import { showFailure } from './showFailure'
import { useFoldSlide } from './useFoldSlide'
import { useProjectDrag } from './useProjectDrag'

// How many trees a group draws at first, and how many more per "Show more". Without projects every chat that isn't
// filed stands in Chats, which then starts with more.
const shownAtFirst = 5
const looseShownAtFirst = 15
const shownPerPress = 10
// How many rows and headings are drawn before the rest: more than a window shows.
const drawnFirst = 30
const foldedKey = 'chat.groups.folded'
// Archived is folded until opened, so its fold can't live in the list of folded groups: none stored would mean open.
const archivedOpenKey = 'chat.groups.archivedOpen'
const collapsedKey = 'chat.branches.collapsed'
const sortsKey = 'chat.groups.sort'
// Which projects were open when they started folded: no longer read.
const openProjectsKey = 'chat.projects.open'
// Folds that are stored but stand for nothing in the list of folded groups any more.
const goneGroups = ['today', 'week', 'older', 'archived']
// The groups that are there whatever the projects are.
const fixedGroups = ['pinned', 'chats', 'archived']
const noChats: ChatItem[] = []
const noProjects: ProjectItem[] = []
const noIds: string[] = []

/** The sidebar's groups of chats (kept current by registerProjects and registerChatList). */
export function ChatList(): React.JSX.Element {
  const { storage } = usePlatform()
  const [folded, setFolded] = useState(() => parseIds(storage.get(foldedKey)))
  const [archivedOpen, setArchivedOpen] = useState(() => storage.get(archivedOpenKey) === 'true')
  const [collapsed, setCollapsed] = useState(() => parseIds(storage.get(collapsedKey)))
  const [sorts, setSorts] = useState(() => parseSorts(storage.get(sortsKey)))
  // The user's own order of the projects; empty while they stand by their newest chat.
  const [order, setOrder] = useState(() => parseIds(storage.get(projectOrderKey)))
  // How many trees the groups that drew more than the first ones show. Not stored.
  const [limits, setLimits] = useState<Partial<Record<string, number>>>({})
  // The chat New project… was chosen for; kept while the dialog closes.
  const [newProjectFor, setNewProjectFor] = useState<ChatItem | null>(null)
  const [naming, setNaming] = useState(false)
  // The project Delete was chosen for, and the headings that take the focus in its place; kept while the dialog closes.
  const [deleting, setDeleting] = useState<{ project: ProjectItem; heirs: string[] } | null>(null)
  const [confirming, setConfirming] = useState(false)
  // The tree that has the focus, an open menu, a dialog or a rename field: it stays drawn beyond the limit, so that an
  // answer in another chat takes nothing away from under the hands.
  const [inUse, setInUse] = useState<string | null>(null)
  const [updateChat] = useUpdateChatMutation()
  const nav = useRef<HTMLElement>(null)
  const slide = useFoldSlide(nav)
  const all = useListChatsQuery({})
  const projects = useListProjectsQuery()
  const route = useAppSelector(selectRoute)
  const openChat = route.chatId

  // Nothing is drawn until both lists are here or have failed, so that no chat is drawn in Chats first and then moves
  // under its project. Before core is there, nothing has failed yet.
  const answered = [all, projects].every(
    (list) => list.data !== undefined || (list.isError && !isCoreUnavailable(list.error))
  )
  // For good: a list that failed counts as unanswered while it is asked again, which would take the whole sidebar away,
  // and the focus with it.
  const [settled, setSettled] = useState(answered)
  if (answered && !settled) setSettled(true)
  const chats = all.data?.chats ?? noChats
  const listed = projects.data?.projects ?? noProjects
  const groups = useMemo(() => sidebarGroups(chats, listed, sorts, order), [chats, listed, sorts, order])
  const page = !route.chatId && !route.newChat ? route.projectId : undefined
  const inOrder = [groups.pinned, ...groups.projects, groups.chats, groups.archived].filter((group) => {
    if (group.project || group.families.length > 0) return true
    return group === groups.chats && (listed.length === 0 || all.data === undefined)
  })
  // The groups below the window are drawn right after the first ones, which would otherwise wait for them.
  const drawAll = useDeferredValue(settled, false)
  let drawn = 0
  const shownGroups = inOrder.filter((group) => {
    if (!drawAll && drawn >= drawnFirst) return false
    drawn += 1 + (foldedNow(group) ? 0 : Math.min(group.families.length, limitOf(group)))
    return true
  })

  const openItem = chats.find((chat) => chat.id === openChat)
  // A message in the open chat makes it the newest one, which moves its row and its project up.
  const openIsNewest = !!openItem && chats.every((chat) => chat.updatedAt <= openItem.updatedAt)
  const openRow = openChat
    ? `[data-chat-row="${openChat}"]`
    : route.projectId
      ? `[data-heading="${route.projectId}"]`
      : null

  // What is open is scrolled into sight when it opens and when it moves up by itself; else the list stays where the
  // user left it. Tried at each render until the row is there: a new chat or project comes from core later.
  const inSight = useRef<{ row: string | null; newest: boolean }>({ row: null, newest: false })
  useLayoutEffect(() => {
    const last = inSight.current
    if (openRow === last.row && (last.newest || !openIsNewest)) {
      last.newest = openIsNewest
      return
    }
    const list = nav.current
    const row = openRow === null ? null : list?.querySelector(openRow)
    if (openRow !== null && !row) return
    inSight.current = { row: openRow, newest: openIsNewest }
    if (row) reveal(row)
  })

  // Not scrollIntoView: it would also scroll the closed sidebar's panel sideways.
  function reveal(element: Element): void {
    const list = nav.current
    if (!list) return
    const seen = list.getBoundingClientRect()
    const { top, bottom } = element.getBoundingClientRect()
    if (top < seen.top) list.scrollTop -= seen.top - top
    else if (bottom > seen.bottom) list.scrollTop += bottom - seen.bottom
  }

  function foldedNow(group: SidebarGroup): boolean {
    return group === groups.archived ? !archivedOpen : folded.includes(group.id)
  }

  function firstOf(group: SidebarGroup): number {
    return group === groups.chats && listed.length === 0 ? looseShownAtFirst : shownAtFirst
  }

  function limitOf(group: SidebarGroup): number {
    return limits[group.id] ?? firstOf(group)
  }

  // Only the focus going elsewhere ends the use: a window that loses the focus gets none of these.
  useEffect(() => {
    const onFocusIn = ({ target }: FocusEvent): void => {
      if (!(target instanceof Element) || nav.current?.contains(target)) return
      if (!target.closest('[role="menu"], [role="dialog"]')) setInUse(null)
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [])

  // The row a request may move to another group, and which rows take the focus in its place: those after it, then
  // those before it from the nearest.
  const moving = useRef<{ row: HTMLElement; heirs: string[] } | null>(null)

  const drawnRows = (): HTMLElement[] =>
    Array.from(nav.current?.querySelectorAll<HTMLElement>('[data-chat-row]') ?? [])

  function move(id: string | null, alone = false): void {
    const rows = drawnRows()
    const index = rows.findIndex((row) => row.dataset.chatRow === id)
    const row = rows[index]
    if (row === undefined) {
      moving.current = null
      return
    }
    // Branches that go with it can't take its place.
    const own = alone ? undefined : row.closest('li')
    const others = [...rows.slice(index + 1), ...rows.slice(0, index).reverse()]
    moving.current = {
      row,
      heirs: others.filter((other) => !own?.contains(other)).map((other) => other.dataset.chatRow!)
    }
  }

  // Without the list of projects, an id it doesn't know may still be a project's.
  const mayStand = (id: string): boolean =>
    !projects.data || fixedGroups.includes(id) || listed.some((project) => project.id === id)

  function storeFolded(ids: string[]): void {
    const kept = ids.filter((id) => !goneGroups.includes(id) && mayStand(id))
    setFolded(kept)
    storage.set(foldedKey, kept.length === 0 ? null : JSON.stringify(kept))
    storage.set(openProjectsKey, null)
  }

  // A group's default isn't stored.
  function sortGroup(id: string, key: SortKey): void {
    const kept = Object.entries({ ...sorts, [id]: key }).filter(
      ([group, value]) => value !== sortKeysOf(group)[0] && mayStand(group)
    )
    const next = Object.fromEntries(kept) as StoredSorts
    setSorts(next)
    storage.set(sortsKey, kept.length === 0 ? null : JSON.stringify(next))
  }

  function unfold(projectId: string): void {
    if (folded.includes(projectId)) storeFolded(folded.filter((id) => id !== projectId))
  }

  function newProject(chat: ChatItem): void {
    setNewProjectFor(chat)
    setNaming(true)
  }

  function moveToNewProject(projectId: string): void {
    if (newProjectFor === null) return
    move(newProjectFor.id, true)
    unfold(projectId)
    updateChat({ id: newProjectFor.id, body: { projectId } })
      .unwrap()
      .catch((error: unknown) => {
        move(null)
        console.error('Could not move the chat to the project', error)
        showFailure(error)
      })
  }

  // A row in another group is drawn anew, which drops the focus it had. Checked once it is gone, not in move(): the
  // menu may not have given the focus back by then.
  useLayoutEffect(() => {
    const moved = moving.current
    if (moved === null || moved.row.isConnected) return
    moving.current = null
    if (document.activeElement !== document.body) return
    const rows = drawnRows()
    const heir = moved.heirs
      .map((id) => rows.find((row) => row.dataset.chatRow === id))
      .find((row) => row !== undefined)
    ;(heir ?? nav.current?.querySelector('button'))?.focus({ preventScroll: true })
  })

  function storeOrder(ids: string[]): void {
    setOrder(ids)
    storage.set(projectOrderKey, ids.length === 0 ? null : JSON.stringify(ids))
  }

  /** Puts a project before another one, or last. From then on all of them keep their places. */
  function moveProject(id: string, before: string | null): void {
    const ids = groups.projects.map((group) => group.id).filter((other) => other !== id)
    const at = before === null ? -1 : ids.indexOf(before)
    ids.splice(at === -1 ? ids.length : at, 0, id)
    reorder(ids, id)
  }

  function stepProject(id: string, by: -1 | 1): void {
    const ids = groups.projects.map((group) => group.id)
    const from = ids.indexOf(id)
    const other = ids[from + by]
    if (from === -1 || other === undefined) return
    ids[from] = other
    ids[from + by] = id
    reorder(ids, id)
  }

  // The project the user acted on stays in sight, and what had the focus keeps it: a row that is put elsewhere in the
  // page loses it.
  function reorder(ids: string[], id: string): void {
    const focused = document.activeElement
    slide(() => storeOrder(ids))
    if (focused instanceof HTMLElement && focused.isConnected) focused.focus({ preventScroll: true })
    const heading = nav.current?.querySelector(`[data-heading="${id}"]`)
    if (heading) reveal(heading)
  }

  const drag = useProjectDrag(nav, (id) => groups.projects.some((group) => group.id === id), moveProject)

  function askDelete(project: ProjectItem): void {
    const ids = groups.projects.map((group) => group.id)
    const index = ids.indexOf(project.id)
    setDeleting({ project, heirs: [...ids.slice(index + 1), ...ids.slice(0, index).reverse()] })
    setConfirming(true)
  }

  function headingAfterDelete(): HTMLElement | null {
    if (deleting === null || nav.current === null) return null
    for (const id of [...deleting.heirs, 'chats']) {
      const button = nav.current.querySelector<HTMLElement>(`[data-heading="${id}"] button`)
      if (button) return button
    }
    const gone = `[data-group="${deleting.project.id}"]`
    return Array.from(nav.current.querySelectorAll('button')).find((button) => !button.closest(gone)) ?? null
  }

  // Both take the focus from the pressed button's place in the page: the button may be gone once the rows are drawn.
  function showMore(group: SidebarGroup, limit: number, button: HTMLElement): void {
    const list = button.closest('nav')
    // The open chat's tree and the one in use may be drawn already.
    const next = group.families.find(
      (node, i) => i >= limit && !holdsChat(node, openChat) && node.chat.id !== inUse
    )
    slide(() => setLimits({ ...limits, [group.id]: limit + shownPerPress }))
    list?.querySelector<HTMLElement>(`[data-chat-row="${next?.chat.id}"]`)?.focus()
  }

  function showFewer(id: string, button: HTMLElement): void {
    const item = button.closest('[data-group]')
    slide(() => setLimits({ ...limits, [id]: undefined }))
    item?.querySelector<HTMLElement>('[data-more]')?.focus()
  }

  function toggleGroup(id: string): void {
    slide(() => {
      setLimits({ ...limits, [id]: undefined })
      if (id === 'archived') {
        setArchivedOpen(!archivedOpen)
        storage.set(archivedOpenKey, archivedOpen ? null : 'true')
        return
      }
      storeFolded(folded.includes(id) ? folded.filter((other) => other !== id) : [...folded, id])
    })
  }

  function toggleBranches(id: string): void {
    const next = collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id]
    slide(() => setCollapsed(next))
    const known = new Set(all.data?.chats.map((c) => c.id))
    const kept = next.filter((c) => known.has(c))
    storage.set(collapsedKey, kept.length === 0 ? null : JSON.stringify(kept))
  }

  const latest = useRef<GroupActions>(null)
  useLayoutEffect(() => {
    latest.current = {
      toggle: toggleGroup,
      toggleBranches,
      sort: sortGroup,
      showMore,
      showFewer,
      stepProject,
      orderByActivity: (id) => reorder([], id),
      askDelete,
      move,
      unfold,
      newProject,
      use: (tree) => setInUse(tree)
    }
  })
  const [actions] = useState<GroupActions>(() => ({
    toggle: (...args) => latest.current?.toggle(...args),
    toggleBranches: (...args) => latest.current?.toggleBranches(...args),
    sort: (...args) => latest.current?.sort(...args),
    showMore: (...args) => latest.current?.showMore(...args),
    showFewer: (...args) => latest.current?.showFewer(...args),
    stepProject: (...args) => latest.current?.stepProject(...args),
    orderByActivity: (...args) => latest.current?.orderByActivity(...args),
    askDelete: (...args) => latest.current?.askDelete(...args),
    move: (...args) => latest.current?.move(...args),
    unfold: (...args) => latest.current?.unfold(...args),
    newProject: (...args) => latest.current?.newProject(...args),
    use: (...args) => latest.current?.use(...args)
  }))

  return (
    <>
      <nav
        ref={nav}
        aria-label="Chats"
        onPointerDown={drag}
        className="relative min-h-0 flex-1 overflow-y-auto pb-2"
      >
        {settled && (
          <ul className="flex flex-col gap-2">
            {shownGroups.map((group) => (
              <Fragment key={group.id}>
                {group === groups.chats && projects.data === undefined && (
                  <li>
                    <div data-slide="projects" className="px-2.5 py-1.5 text-[13px] text-muted-foreground">
                      <p>Projects couldn&apos;t be loaded</p>
                      <Button
                        variant="outline"
                        size="xs"
                        aria-label="Try again: projects"
                        className="mt-1.5"
                        onClick={() => void projects.refetch()}
                      >
                        Try again
                      </Button>
                    </div>
                  </li>
                )}
                <ChatGroup
                  group={group}
                  folded={foldedNow(group)}
                  collapsed={group.families.some(({ branches }) => branches.length > 0) ? collapsed : noIds}
                  sort={sortOf(group.id, sorts)}
                  limitAtFirst={firstOf(group)}
                  limit={limitOf(group)}
                  openChat={group.families.some((node) => holdsChat(node, openChat)) ? openChat : undefined}
                  inUse={group.families.some(({ chat }) => chat.id === inUse) ? inUse : null}
                  first={group === groups.projects[0]}
                  last={group === groups.projects.at(-1)}
                  ordered={order.length > 0}
                  page={group.project !== undefined && group.id === page}
                  message={
                    group !== groups.chats || group.families.length > 0
                      ? undefined
                      : all.data === undefined
                        ? "Chats couldn't be loaded"
                        : 'No chats yet'
                  }
                  onRetry={group === groups.chats && all.data === undefined ? all.refetch : undefined}
                  on={actions}
                />
              </Fragment>
            ))}
          </ul>
        )}
      </nav>
      <NewProjectDialog
        open={naming}
        onOpenChange={setNaming}
        onCreated={(project) => moveToNewProject(project.id)}
      />
      <DeleteProjectDialog
        project={deleting?.project ?? null}
        open={confirming}
        onOpenChange={setConfirming}
        focusAfterDelete={headingAfterDelete}
      />
    </>
  )
}
