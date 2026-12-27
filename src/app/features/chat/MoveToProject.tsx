import { FolderInput } from 'lucide-react'
import type { ChatItem } from '@app/core/generated'
import { menuParts, type MenuFamily } from './menuFamilies'
import { ProjectChoices } from './ProjectChoices'

/** A chat menu's Move to project: no project, the projects, and a new one. */
export function MoveToProject({
  menu,
  chat,
  onChoose,
  onNew
}: {
  menu: MenuFamily
  chat: ChatItem
  onChoose(projectId: string): void
  onNew(): void
}): React.JSX.Element {
  const { Sub, SubTrigger, SubContent } = menuParts(menu)
  return (
    <Sub>
      <SubTrigger>
        <FolderInput aria-hidden className="size-3.5 text-muted-foreground" />
        Move to project
      </SubTrigger>
      <SubContent className="w-56">
        <ProjectChoices menu={menu} current={chat.projectId} onChoose={onChoose} onNew={onNew} />
      </SubContent>
    </Sub>
  )
}
