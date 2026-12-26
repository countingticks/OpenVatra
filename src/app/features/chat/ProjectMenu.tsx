import { useState } from 'react'
import { MoreHorizontal, PenLine, Plus, Trash2 } from 'lucide-react'
import type { ProjectItem } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@app/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@app/ui/dropdown-menu'
import { Hint } from '@app/ui/Hint'

/** A project's actions: its … button, and the same menu on a right click of the row given as children. */
export function ProjectMenu({
  project,
  onRename,
  onDelete,
  triggerClassName,
  triggerRef,
  children
}: {
  project: ProjectItem
  onRename(): void
  /** Called once the menu has closed. */
  onDelete(): void
  triggerClassName: string
  triggerRef?: React.Ref<HTMLButtonElement>
  children?: React.ReactNode
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  // What the chosen item does once the menu has closed and given the focus back.
  const [next, setNext] = useState<'chat' | 'rename' | 'delete' | null>(null)
  // Rename's field takes focus once the menu has closed, so the closing menu mustn't hand it back.
  const finalFocus = next !== 'rename'
  const onClosed = (open: boolean): void => {
    if (open || next === null) return
    setNext(null)
    if (next === 'chat') dispatch(navigated({ tab: 'chat', projectId: project.id, newChat: true }))
    else if (next === 'rename') onRename()
    else onDelete()
  }
  const dropdown = (
    <DropdownMenu onOpenChangeComplete={onClosed}>
      <Hint label="Actions">
        <DropdownMenuTrigger
          ref={triggerRef}
          aria-label={`Actions for ${project.name}`}
          className={cn(
            'grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden',
            triggerClassName
          )}
        >
          <MoreHorizontal aria-hidden className="size-4" />
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="start" className="w-44" finalFocus={finalFocus}>
        <DropdownMenuItem onClick={() => setNext('chat')}>
          <Plus aria-hidden className="size-3.5 text-muted-foreground" />
          New chat
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => setNext('rename')}>
          <PenLine aria-hidden className="size-3.5 text-muted-foreground" />
          Rename
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onClick={() => setNext('delete')}>
          <Trash2 aria-hidden className="size-3.5" />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  if (children === undefined) return dropdown
  return (
    <ContextMenu onOpenChangeComplete={onClosed}>
      <ContextMenuTrigger className="group relative flex">
        {children}
        {dropdown}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44" finalFocus={finalFocus}>
        <ContextMenuItem onClick={() => setNext('chat')}>
          <Plus aria-hidden className="size-3.5 text-muted-foreground" />
          New chat
        </ContextMenuItem>
        <ContextMenuItem onClick={() => setNext('rename')}>
          <PenLine aria-hidden className="size-3.5 text-muted-foreground" />
          Rename
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onClick={() => setNext('delete')}>
          <Trash2 aria-hidden className="size-3.5" />
          Delete
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
