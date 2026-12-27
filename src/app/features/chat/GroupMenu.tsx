import { useState } from 'react'
import { MoreHorizontal, PenLine, Settings2, Trash2 } from 'lucide-react'
import type { ProjectItem } from '@app/core/generated'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@app/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@app/ui/dropdown-menu'
import { Hint } from '@app/ui/Hint'
import { sidebarIconButton } from '@app/ui/sidebarStyles'
import { menuParts, type MenuFamily } from './menuFamilies'

/** A project heading's actions: its … button, and the same menu on a right click of the heading given as children. */
export function GroupMenu({
  project,
  onRename,
  onDelete,
  children
}: {
  project: ProjectItem
  onRename(): void
  /** Called once the menu has closed. */
  onDelete(): void
  children: React.ReactNode
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  // What the chosen item does once the menu has closed and given the focus back.
  const [next, setNext] = useState<'settings' | 'rename' | 'delete' | null>(null)
  // Rename's field takes focus once the menu has closed, so the closing menu mustn't hand it back.
  const finalFocus = next !== 'rename'
  const onClosed = (open: boolean): void => {
    if (open || next === null) return
    setNext(null)
    if (next === 'settings') dispatch(navigated({ tab: 'chat', projectId: project.id }))
    else if (next === 'rename') onRename()
    else onDelete()
  }

  function items(menu: MenuFamily): React.JSX.Element {
    const { Item, Separator } = menuParts(menu)
    return (
      <>
        <Item onClick={() => setNext('settings')}>
          <Settings2 aria-hidden className="size-3.5 text-muted-foreground" />
          Project settings
        </Item>
        <Item onClick={() => setNext('rename')}>
          <PenLine aria-hidden className="size-3.5 text-muted-foreground" />
          Rename
        </Item>
        <Separator />
        <Item variant="destructive" onClick={() => setNext('delete')}>
          <Trash2 aria-hidden className="size-3.5" />
          Delete
        </Item>
      </>
    )
  }

  return (
    <ContextMenu onOpenChangeComplete={onClosed}>
      <ContextMenuTrigger className="flex min-w-0 flex-1 items-center">
        {children}
        <DropdownMenu onOpenChangeComplete={onClosed}>
          <Hint label="Actions">
            <DropdownMenuTrigger
              data-actions=""
              aria-label={`Actions for ${project.name}`}
              className={cn(sidebarIconButton, 'shrink-0 data-popup-open:bg-sidebar-accent')}
            >
              <MoreHorizontal aria-hidden className="size-4" />
            </DropdownMenuTrigger>
          </Hint>
          <DropdownMenuContent align="start" className="w-[216px]" finalFocus={finalFocus}>
            {items('dropdown')}
          </DropdownMenuContent>
        </DropdownMenu>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-[216px]" finalFocus={finalFocus}>
        {items('context')}
      </ContextMenuContent>
    </ContextMenu>
  )
}
