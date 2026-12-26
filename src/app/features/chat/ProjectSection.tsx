import { useState } from 'react'
import { Plus } from 'lucide-react'
import { cn } from '@app/lib/utils'
import { usePlatform } from '@app/platform/usePlatform'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { Hint } from '@app/ui/Hint'
import { sidebarIconButton } from '@app/ui/sidebarStyles'
import { chatCount, holdsChat, parseIds, type ChatNode, type ProjectNode } from './chatGroups'
import { NewProjectDialog } from './NewProjectDialog'
import { ProjectRow } from './ProjectRow'

const shownAtFirst = 5
// Projects are folded until opened, so the open ones are stored: none stored means all folded.
const openKey = 'chat.projects.open'
const moreClass =
  'w-full rounded-sm py-1.5 pr-8 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden'

/** The sidebar's projects, the one used last first, each folding out its newest chats. */
export function ProjectSection({
  projects,
  failed,
  page,
  held,
  openChat,
  renderNode
}: {
  /** Undefined while they load. */
  projects: ProjectNode[] | undefined
  failed: boolean
  /** The project whose page is open. */
  page: string | undefined
  /** The project of what is open, which is always drawn. */
  held: string | undefined
  openChat: string | undefined
  /** Draws a tree of chats; pathOnly: only the branches that lead to the open chat. */
  renderNode(node: ChatNode, depth: number, pathOnly: boolean): React.JSX.Element
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const { storage } = usePlatform()
  const [open, setOpen] = useState(() => parseIds(storage.get(openKey)))
  const [all, setAll] = useState(false)
  const [creating, setCreating] = useState(false)

  const few = projects?.filter(({ project }, i) => i < shownAtFirst || project.id === held) ?? []
  const shown = all && projects ? projects : few
  const hidden = (projects?.length ?? 0) - few.length

  function toggle(id: string): void {
    const next = open.includes(id) ? open.filter((other) => other !== id) : [...open, id]
    setOpen(next)
    const kept = next.filter((other) => projects?.some(({ project }) => project.id === other))
    storage.set(openKey, kept.length === 0 ? null : JSON.stringify(kept))
  }

  function renderProject({ project, families }: ProjectNode): React.JSX.Element {
    const isOpen = open.includes(project.id)
    const rows = families.filter((node, i) => (isOpen && i < shownAtFirst) || holdsChat(node, openChat))
    const more = isOpen
      ? families.reduce((sum, node) => (rows.includes(node) ? sum : sum + chatCount(node)), 0)
      : 0
    return (
      <ProjectRow
        key={project.id}
        project={project}
        current={project.id === page}
        expanded={families.length > 0 ? isOpen : undefined}
        onToggle={() => toggle(project.id)}
      >
        {rows.length > 0 && (
          <>
            {rows.map((node) => renderNode(node, 1, !isOpen))}
            {more > 0 && (
              <li>
                <button
                  type="button"
                  aria-label={`${more} more ${more === 1 ? 'chat' : 'chats'} of ${project.name}`}
                  onClick={() => dispatch(navigated({ tab: 'chat', projectId: project.id }))}
                  className={cn(moreClass, 'pl-9')}
                >
                  {more} more
                </button>
              </li>
            )}
          </>
        )}
      </ProjectRow>
    )
  }

  return (
    <section aria-labelledby="projects-heading" className="flex flex-col">
      <div className="flex items-center justify-between pt-[18px] pr-0.5 pb-1.5 pl-2.5">
        <h2 id="projects-heading" className="text-xs font-medium text-muted-foreground">
          Projects
        </h2>
        <Hint label="New project" side="bottom">
          <button
            type="button"
            aria-label="New project"
            onClick={() => setCreating(true)}
            className={sidebarIconButton}
          >
            <Plus aria-hidden className="size-3.5" />
          </button>
        </Hint>
      </div>
      {failed ? (
        <p className="px-2.5 py-1.5 text-[13px] text-muted-foreground">Projects couldn&apos;t be loaded</p>
      ) : (
        shown.length > 0 && (
          <ul aria-labelledby="projects-heading" className="flex flex-col gap-0.5">
            {shown.map(renderProject)}
            {hidden > 0 && (
              <li key="more">
                <button type="button" onClick={() => setAll(!all)} className={cn(moreClass, 'pl-6')}>
                  {all ? 'Show fewer' : `Show ${hidden} more`}
                </button>
              </li>
            )}
          </ul>
        )
      )}
      <NewProjectDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={({ id }) => dispatch(navigated({ tab: 'chat', projectId: id }))}
      />
    </section>
  )
}
