import type { ChatItem, ProjectItem } from '@app/core/generated'

/** A chat and the chats branched directly from it, each with its own branches. */
export interface ChatNode {
  chat: ChatItem
  branches: ChatNode[]
}

/** How far a branch is indented: deeper ones stay at this depth, still nested under their source. */
export const maxBranchDepth = 3

/** What a group is ordered by; `filed` is the date a chat was pinned or archived, for those two groups only. */
export type SortKey = 'filed' | 'used' | 'created' | 'name'

/** The sorts chosen for groups, by group id; a group without one has its default. */
export type StoredSorts = Readonly<Record<string, Exclude<SortKey, 'filed'>>>

/** The sorts a group offers, its default first. */
export const sortKeysOf = (id: string): SortKey[] =>
  id === 'pinned' || id === 'archived' ? ['filed', 'used', 'created', 'name'] : ['used', 'created', 'name']

export const sortOf = (id: string, sorts: StoredSorts): SortKey => sorts[id] ?? sortKeysOf(id)[0]!

/** The stored sorts; whatever isn't one is left out. */
export function parseSorts(raw: string | null): StoredSorts {
  try {
    const value: unknown = raw === null ? {} : JSON.parse(raw)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    const stored = Object.entries(value).filter(
      ([, key]) => key === 'used' || key === 'created' || key === 'name'
    )
    return Object.fromEntries(stored) as StoredSorts
  } catch {
    return {}
  }
}

// One for the module: localeCompare would make its own at every call.
const names = new Intl.Collator(undefined, { sensitivity: 'accent', numeric: true })

/** A tree with the newest `updatedAt` of its members. */
type Dated = ChatNode & { newest: number }

/**
 * The chats as trees, each root with the chats branched from it that share its group. Trees and siblings are in the
 * input order; `sortTrees` orders them.
 */
function chatTrees(chats: readonly ChatItem[], projects: readonly ProjectItem[]): Dated[] {
  const byId = new Map(chats.map((chat) => [chat.id, chat]))
  const known = new Set(projects.map((project) => project.id))
  // A chat whose project isn't in the list stands with those that have none.
  const projectOf = (chat: ChatItem): string | undefined =>
    chat.projectId !== undefined && known.has(chat.projectId) ? chat.projectId : undefined
  // A pinned chat leaves its source's tree; archived chats and the others never share one, nor do two projects.
  const parentOf = (chat: ChatItem): ChatItem | undefined => {
    const source = chat.branchedFrom?.chatId
    const parent = source === undefined ? undefined : byId.get(source)
    if (parent === undefined || chat.pinnedAt !== undefined) return undefined
    if (projectOf(chat) !== projectOf(parent)) return undefined
    return (chat.archivedAt === undefined) === (parent.archivedAt === undefined) ? parent : undefined
  }
  // A chat that reaches itself through its parents is a root, so a loop cannot hang the walk or hide a chat.
  const inLoop = (chat: ChatItem): boolean => {
    let current = parentOf(chat)
    for (let steps = 0; current !== undefined && steps <= byId.size; steps++) {
      if (current === chat) return true
      current = parentOf(current)
    }
    return false
  }

  const nodes = new Map<string, Dated>(
    chats.map((chat) => [chat.id, { chat, branches: [], newest: chat.updatedAt }])
  )
  const roots: Dated[] = []
  for (const chat of chats) {
    const node = nodes.get(chat.id)
    const parent = parentOf(chat)
    if (node === undefined) continue
    if (parent === undefined || inLoop(chat)) roots.push(node)
    else nodes.get(parent.id)?.branches.push(node)
  }
  const settle = (node: Dated): number => {
    for (const child of node.branches) node.newest = Math.max(node.newest, settle(child as Dated))
    return node.newest
  }
  roots.forEach(settle)
  return roots
}

/** Orders the trees and, under each chat, its branches. Stable, so ties keep the input order. */
function sortTrees(nodes: ChatNode[], compare: (a: Dated, b: Dated) => number): void {
  nodes.sort((a, b) => compare(a as Dated, b as Dated))
  for (const node of nodes) sortTrees(node.branches, compare)
}

const compareBy: Record<Exclude<SortKey, 'filed'>, (a: Dated, b: Dated) => number> = {
  used: (a, b) => b.newest - a.newest,
  created: (a, b) => b.chat.createdAt - a.chat.createdAt,
  name: (a, b) => names.compare(a.chat.title, b.chat.title)
}

/** One group of the sidebar: `pinned`, `chats`, `archived`, or a project under its id. */
export interface SidebarGroup {
  id: string
  label: string
  project?: ProjectItem
  families: ChatNode[]
}

/**
 * The sidebar's groups. A chat stands in Archived, else Pinned, else its project, else Chats. Each group is ordered by
 * its sort; the projects are ordered by `orderProjects`, whatever the sorts are.
 */
export function sidebarGroups(
  chats: readonly ChatItem[],
  projects: readonly ProjectItem[],
  sorts: StoredSorts,
  order: readonly string[] = []
): { pinned: SidebarGroup; projects: SidebarGroup[]; chats: SidebarGroup; archived: SidebarGroup } {
  const pinned: SidebarGroup = { id: 'pinned', label: 'Pinned', families: [] }
  const loose: SidebarGroup = { id: 'chats', label: 'Chats', families: [] }
  const archived: SidebarGroup = { id: 'archived', label: 'Archived', families: [] }
  const byProject = new Map<string, SidebarGroup>(
    orderProjects(chats, projects, order).map((project) => [
      project.id,
      { id: project.id, label: project.name, project, families: [] }
    ])
  )
  for (const root of chatTrees(chats, projects)) {
    const { chat } = root
    const group =
      chat.archivedAt !== undefined
        ? archived
        : chat.pinnedAt !== undefined
          ? pinned
          : (byProject.get(chat.projectId ?? '') ?? loose)
    group.families.push(root)
  }
  for (const group of [pinned, loose, archived, ...byProject.values()]) {
    const key = sortOf(group.id, sorts)
    if (key !== 'filed') {
      sortTrees(group.families, compareBy[key])
      continue
    }
    const filedAt = ({ chat }: ChatNode): number => (group === pinned ? chat.pinnedAt! : chat.archivedAt!)
    group.families.sort((a, b) => filedAt(b) - filedAt(a))
    // Branches have no place of their own by the filed date.
    for (const family of group.families) sortTrees(family.branches, compareBy.used)
  }
  return { pinned, projects: [...byProject.values()], chats: loose, archived }
}

/** Whether a chat of the group is answering and isn't drawn while the group is folded. */
export function hidesAnswer(group: SidebarGroup, openChat: string | undefined): boolean {
  const hidden = (node: ChatNode): boolean => {
    const state = node.chat.activeRun?.state
    if ((state === 'queued' || state === 'running') && !holdsChat(node, openChat)) return true
    return node.branches.some(hidden)
  }
  return group.families.some(hidden)
}

/**
 * The projects, the one with the newest chat first. Every chat of a project counts, the pinned and archived ones too;
 * one without chats stands by when it was made. Ties keep the list's order. `order`: the ids in the user's own order,
 * once they moved one; a project made since stands above those.
 */
export function orderProjects(
  chats: readonly ChatItem[],
  projects: readonly ProjectItem[],
  order: readonly string[] = []
): ProjectItem[] {
  const newest = new Map<string, number>()
  for (const { projectId, updatedAt } of chats) {
    if (projectId !== undefined)
      newest.set(projectId, Math.max(newest.get(projectId) ?? updatedAt, updatedAt))
  }
  const placeOf = (project: ProjectItem): number => newest.get(project.id) ?? project.createdAt
  const own = new Map(order.map((id, i) => [id, i]))
  const ownPlace = (project: ProjectItem): number => own.get(project.id) ?? -1
  return [...projects].sort((a, b) => ownPlace(a) - ownPlace(b) || placeOf(b) - placeOf(a))
}

/** Where the window keeps the user's own order of the projects, as a list of ids. */
export const projectOrderKey = 'chat.projects.order'

/** Whether the tree has this chat. */
export const holdsChat = (node: ChatNode, id: string | undefined): boolean =>
  node.chat.id === id || node.branches.some((branch) => holdsChat(branch, id))

/** A stored list of ids; anything else reads as an empty one. */
export function parseIds(raw: string | null): string[] {
  try {
    const value: unknown = raw === null ? [] : JSON.parse(raw)
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}
