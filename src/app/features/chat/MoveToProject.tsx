import { Plus, FolderInput } from 'lucide-react'
import { useListChatsQuery, useListProjectsQuery, type ChatItem } from '@app/core/generated'
import {
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@app/ui/context-menu'
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@app/ui/dropdown-menu'
import { groupSidebar } from './chatGroups'

/** The same submenu is drawn in the … menu and in the right-click menu, each of its own family. */
const dropdownParts = {
  Sub: DropdownMenuSub,
  SubTrigger: DropdownMenuSubTrigger,
  SubContent: DropdownMenuSubContent,
  RadioGroup: DropdownMenuRadioGroup,
  RadioItem: DropdownMenuRadioItem,
  Separator: DropdownMenuSeparator,
  Item: DropdownMenuItem
}
const contextParts = {
  Sub: ContextMenuSub,
  SubTrigger: ContextMenuSubTrigger,
  SubContent: ContextMenuSubContent,
  RadioGroup: ContextMenuRadioGroup,
  RadioItem: ContextMenuRadioItem,
  Separator: ContextMenuSeparator,
  Item: ContextMenuItem
}
const families = { dropdown: dropdownParts, context: contextParts }
type Family = keyof typeof families

/** Its own component, so the lists are read only while the submenu is open. */
function Choices({
  menu,
  chat,
  onChoose,
  onNew
}: {
  menu: Family
  chat: ChatItem
  onChoose(projectId: string): void
  onNew(): void
}): React.JSX.Element {
  const chats = useListChatsQuery({}).data?.chats ?? []
  const projects = useListProjectsQuery().data?.projects ?? []
  // The order of the sidebar; the time only decides the date groups, which aren't used here.
  const ordered = groupSidebar(chats, projects, 0).projects
  const current = ordered.find(({ project }) => project.id === chat.projectId)?.project.id ?? ''
  const { RadioGroup, RadioItem, Separator, Item } = families[menu] as typeof dropdownParts
  return (
    <>
      <RadioGroup
        value={current}
        onValueChange={(value: string) => {
          if (value !== current) onChoose(value)
        }}
        className="max-h-56 overflow-y-auto"
      >
        <RadioItem value="" closeOnClick>
          No project
        </RadioItem>
        {ordered.map(({ project }) => (
          <RadioItem key={project.id} value={project.id} closeOnClick title={project.name}>
            <span className="min-w-0 truncate">{project.name}</span>
          </RadioItem>
        ))}
      </RadioGroup>
      <Separator />
      <Item onClick={onNew}>
        <Plus aria-hidden className="size-3.5 text-muted-foreground" />
        New project…
      </Item>
    </>
  )
}

/** A chat menu's Move to project: no project, the projects, and a new one. */
export function MoveToProject(props: {
  menu: Family
  chat: ChatItem
  onChoose(projectId: string): void
  onNew(): void
}): React.JSX.Element {
  // The two families take the same props here; only their types differ.
  const { Sub, SubTrigger, SubContent } = families[props.menu] as typeof dropdownParts
  return (
    <Sub>
      <SubTrigger>
        <FolderInput aria-hidden className="size-3.5 text-muted-foreground" />
        Move to project
      </SubTrigger>
      <SubContent className="w-56">
        <Choices {...props} />
      </SubContent>
    </Sub>
  )
}
