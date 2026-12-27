import type { ChatItem, ProjectItem } from '@app/core/generated'

/** A chat and the chats branched directly from it, each with its own branches. */
export interface ChatNode {
  chat: ChatItem
  branches: ChatNode[]
}

/** How far a branch is indented: deeper ones stay at this depth, still nested under their source. */
export const maxBranchDepth = 3

/** A tree with the newest `updatedAt` of its members. */
type Dated = ChatNode & { newest: number }

/**
 * The chats as trees, each root with the chats branched from it that share its group. Trees and siblings are newest
 * subtree first, ties in the input order.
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
    node.branches.sort((a, b) => (b as Dated).newest - (a as Dated).newest)
    return node.newest
  }
  roots.forEach(settle)
  roots.sort((a, b) => b.newest - a.newest)
  return roots
}

/** One group of the sidebar: `pinned`, `chats`, `archived`, or a project under its id. */
export interface SidebarGroup {
  id: string
  label: string
  project?: ProjectItem
  families: ChatNode[]
}

/**
 * The sidebar's groups. A chat stands in Archived, else Pinned, else its project, else Chats. Pinned and Archived are
 * latest filed first, the others newest first; the projects are ordered by `orderProjects`.
 */
export function sidebarGroups(
  chats: readonly ChatItem[],
  projects: readonly ProjectItem[]
): { pinned: SidebarGroup; projects: SidebarGroup[]; chats: SidebarGroup; archived: SidebarGroup } {
  const pinned: SidebarGroup = { id: 'pinned', label: 'Pinned', families: [] }
  const loose: SidebarGroup = { id: 'chats', label: 'Chats', families: [] }
  const archived: SidebarGroup = { id: 'archived', label: 'Archived', families: [] }
  const byProject = new Map<string, SidebarGroup>(
    orderProjects(chats, projects).map((project) => [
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
  // Stable, so ties keep the order above.
  pinned.families.sort((a, b) => b.chat.pinnedAt! - a.chat.pinnedAt!)
  archived.families.sort((a, b) => b.chat.archivedAt! - a.chat.archivedAt!)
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
 * one without chats stands by when it was made. Ties keep the list's order.
 */
export function orderProjects(chats: readonly ChatItem[], projects: readonly ProjectItem[]): ProjectItem[] {
  const newest = new Map<string, number>()
  for (const { projectId, updatedAt } of chats) {
    if (projectId !== undefined)
      newest.set(projectId, Math.max(newest.get(projectId) ?? updatedAt, updatedAt))
  }
  const placeOf = (project: ProjectItem): number => newest.get(project.id) ?? project.createdAt
  return [...projects].sort((a, b) => placeOf(b) - placeOf(a))
}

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
