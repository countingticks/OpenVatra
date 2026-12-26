import { useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import type { ProjectItem } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { Hint } from '@app/ui/Hint'
import { sidebarIconButton } from '@app/ui/sidebarStyles'
import { chatCount, holdsChat, type ChatNode, type ProjectNode } from './chatGroups'
import { DeleteProjectDialog } from './DeleteProjectDialog'
import { NewProjectDialog } from './NewProjectDialog'
import { ProjectRow } from './ProjectRow'

const shownAtFirst = 5
const moreClass =
  'w-full rounded-sm py-1.5 pr-8 text-left text-xs text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden'

/** The sidebar's projects, the one used last first, each folding out its newest chats. */
export function ProjectSection({
  projects,
  failed,
  page,
  held,
  openChat,
  open,
  onToggle,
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
  /** The unfolded projects. */
  open: string[]
  onToggle(projectId: string): void
  /** Draws a tree of chats; pathOnly: only the branches that lead to the open chat. */
  renderNode(node: ChatNode, depth: number, pathOnly: boolean): React.JSX.Element
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const [all, setAll] = useState(false)
  const [creating, setCreating] = useState(false)
  // The project Delete was chosen for, and the rows that take the focus in its place; kept while the dialog closes.
  const [deleting, setDeleting] = useState<{ project: ProjectItem; heirs: string[] } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const section = useRef<HTMLElement>(null)
  const newButton = useRef<HTMLButtonElement>(null)

  const drawnRows = (): HTMLElement[] =>
    Array.from(section.current?.querySelectorAll<HTMLElement>('[data-project-row]') ?? [])

  function askDelete(project: ProjectItem): void {
    const ids = drawnRows().map((row) => row.dataset.projectRow!)
    const index = ids.indexOf(project.id)
    setDeleting({ project, heirs: [...ids.slice(index + 1), ...ids.slice(0, index).reverse()] })
    setConfirming(true)
  }

  function heir(): HTMLElement | null {
    const rows = drawnRows()
    const next = deleting?.heirs
      .map((id) => rows.find((row) => row.dataset.projectRow === id))
      .find((row) => row !== undefined)
    return next ?? newButton.current
  }

  const few = projects?.filter(({ project }, i) => i < shownAtFirst || project.id === held) ?? []
  const shown = all && projects ? projects : few
  const hidden = (projects?.length ?? 0) - few.length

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
        onToggle={() => onToggle(project.id)}
        onDelete={() => askDelete(project)}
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
    <section ref={section} aria-labelledby="projects-heading" className="flex flex-col">
      <div className="flex items-center justify-between pt-[18px] pr-0.5 pb-1.5 pl-2.5">
        <h2 id="projects-heading" className="text-xs font-medium text-muted-foreground">
          Projects
        </h2>
        <Hint label="New project" side="bottom">
          <button
            ref={newButton}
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
      <DeleteProjectDialog
        project={deleting?.project ?? null}
        open={confirming}
        onOpenChange={setConfirming}
        focusAfterDelete={heir}
      />
    </section>
  )
}
