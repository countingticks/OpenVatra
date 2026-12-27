import { useRef, useState } from 'react'
import { Folder } from 'lucide-react'
import type { ProjectItem } from '@app/core/generated'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@app/ui/dropdown-menu'
import { NewProjectDialog } from './NewProjectDialog'
import { ProjectChoices } from './ProjectChoices'

/**
 * A closing menu or dialog hands the focus back in a microtask: act after it, so that it can't undo the message box
 * taking the focus.
 */
const afterFocusReturns = (action: () => void): void => void setTimeout(action)

/** The chat's project under the message box; click to put the chat in another one. */
export function ProjectPicker({
  project,
  disabled,
  onChoose
}: {
  /** The project the chat is in, or a new chat will be in; undefined for none, or while it isn't known. */
  project: ProjectItem | undefined
  disabled: boolean
  /** '' is no project. */
  onChoose(projectId: string): void
}): React.JSX.Element {
  // What the chosen item does once the menu has closed and given the focus back.
  const next = useRef<{ projectId: string } | 'new' | null>(null)
  const [naming, setNaming] = useState(false)
  const name = project?.name ?? 'No project'
  return (
    <>
      {/* Not modal, like the model button: a click on another button opens it at once. */}
      <DropdownMenu
        modal={false}
        onOpenChangeComplete={(open) => {
          const chosen = next.current
          if (open || chosen === null) return
          next.current = null
          afterFocusReturns(() => {
            if (chosen === 'new') setNaming(true)
            else onChoose(chosen.projectId)
          })
        }}
      >
        <DropdownMenuTrigger
          disabled={disabled}
          aria-label={`Project: ${name}`}
          className="flex h-7 max-w-[220px] items-center gap-1.5 rounded-sm px-2 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-50 data-popup-open:bg-accent data-popup-open:text-foreground focus-visible:data-popup-open:bg-focus-fill"
        >
          <Folder aria-hidden className="size-3.5 shrink-0 -translate-y-px" />
          <span className="min-w-0 fade-cut" title={name}>
            {name}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" className="w-64" aria-label="Project" aria-labelledby={undefined}>
          <ProjectChoices
            menu="dropdown"
            current={project?.id}
            onChoose={(projectId) => (next.current = { projectId })}
            onNew={() => (next.current = 'new')}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <NewProjectDialog
        open={naming}
        onOpenChange={setNaming}
        onCreated={(created) => afterFocusReturns(() => onChoose(created.id))}
      />
    </>
  )
}
