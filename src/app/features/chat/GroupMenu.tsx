import { useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Clock,
  MoreHorizontal,
  PenLine,
  Settings2,
  Trash2
} from 'lucide-react'
import { cn } from '@app/lib/utils'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@app/ui/context-menu'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@app/ui/dropdown-menu'
import { Hint } from '@app/ui/Hint'
import { sidebarIconButton } from '@app/ui/sidebarStyles'
import { sortKeysOf, type SidebarGroup, type SortKey } from './chatGroups'
import { menuParts, type MenuFamily } from './menuFamilies'

/** What the menu offers for the place of a project; left out: it can't go there. */
export interface ProjectMoves {
  up?(): void
  down?(): void
  /** Back to the newest chat first, once the user has an order of their own. */
  byActivity?(): void
}

/**
 * A heading's actions: its … button, and the same menu on a right click of the heading given as children. A group that
 * has nothing to offer gets neither.
 */
export function GroupMenu({
  group,
  sort,
  onSort,
  moves,
  onRename,
  onDelete,
  children
}: {
  group: SidebarGroup
  sort: SortKey
  onSort(key: SortKey): void
  moves?: ProjectMoves
  /** Given for a project's group, as moves and onDelete are. */
  onRename?(): void
  /** Called once the menu has closed. */
  onDelete?(): void
  children: React.ReactNode
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const { project } = group
  const sortable = group.families.length > 0
  const offers = sortable || project !== undefined
  // Where a right click's menu gives the focus back: the heading it was opened on can't hold it.
  const actions = useRef<HTMLButtonElement>(null)
  const labels: Record<SortKey, string> = {
    filed: group.id === 'archived' ? 'Date archived' : 'Date pinned',
    used: 'Last activity',
    created: 'Created',
    name: 'Name'
  }
  // What the chosen item does once the menu has closed and given the focus back.
  const [next, setNext] = useState<'settings' | 'rename' | 'delete' | keyof ProjectMoves | null>(null)
  // Rename's field takes focus once the menu has closed, so the closing menu mustn't hand it back.
  const finalFocus = next !== 'rename'
  const onClosed = (open: boolean): void => {
    if (open || next === null) return
    setNext(null)
    if (next === 'settings') dispatch(navigated({ tab: 'chat', projectId: project!.id }))
    else if (next === 'rename') onRename?.()
    else if (next === 'delete') onDelete?.()
    else moves?.[next]?.()
  }

  function sortChoices(menu: MenuFamily): React.JSX.Element {
    const { RadioGroup, RadioItem } = menuParts(menu)
    return (
      <RadioGroup value={sort} onValueChange={(value) => onSort(value as SortKey)}>
        {sortKeysOf(group.id).map((key) => (
          <RadioItem key={key} value={key} closeOnClick>
            {labels[key]}
          </RadioItem>
        ))}
      </RadioGroup>
    )
  }

  function items(menu: MenuFamily): React.JSX.Element {
    const { Item, Separator, Sub, SubTrigger, SubContent, Group, Label: Heading } = menuParts(menu)
    if (project === undefined) {
      return (
        <Group>
          <Heading>Sort by</Heading>
          {sortChoices(menu)}
        </Group>
      )
    }
    return (
      <>
        {sortable && (
          <>
            <Sub>
              <SubTrigger>
                <ArrowDownUp aria-hidden className="size-3.5 text-muted-foreground" />
                Sort by{' '}
                <span className="flex-1 text-right text-xs text-muted-foreground">{labels[sort]}</span>
              </SubTrigger>
              <SubContent className="w-40 shadow-lg">{sortChoices(menu)}</SubContent>
            </Sub>
            <Separator />
          </>
        )}
        {(moves?.up || moves?.down) && (
          <>
            <Item disabled={!moves.up} onClick={() => setNext('up')}>
              <ArrowUp aria-hidden className="size-3.5 text-muted-foreground" />
              Move up
            </Item>
            <Item disabled={!moves.down} onClick={() => setNext('down')}>
              <ArrowDown aria-hidden className="size-3.5 text-muted-foreground" />
              Move down
            </Item>
            {moves.byActivity && (
              <Item onClick={() => setNext('byActivity')}>
                <Clock aria-hidden className="size-3.5 text-muted-foreground" />
                Projects by last activity
              </Item>
            )}
            <Separator />
          </>
        )}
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
    <ContextMenu disabled={!offers} onOpenChangeComplete={onClosed}>
      <ContextMenuTrigger className="flex min-w-0 flex-1 items-center">
        {children}
        {offers && (
          <DropdownMenu onOpenChangeComplete={onClosed}>
            <Hint label="Actions">
              <DropdownMenuTrigger
                ref={actions}
                data-actions=""
                aria-label={`Actions for ${group.label}`}
                className={cn(sidebarIconButton, 'shrink-0 data-popup-open:bg-sidebar-accent')}
              >
                <MoreHorizontal aria-hidden className="size-4" />
              </DropdownMenuTrigger>
            </Hint>
            <DropdownMenuContent align="start" className="w-[216px]" finalFocus={finalFocus}>
              {items('dropdown')}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </ContextMenuTrigger>
      {offers && (
        <ContextMenuContent className="w-[216px]" finalFocus={finalFocus && actions}>
          {items('context')}
        </ContextMenuContent>
      )}
    </ContextMenu>
  )
}
