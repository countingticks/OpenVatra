import { Plus } from 'lucide-react'
import { useListChatsQuery, useListProjectsQuery } from '@app/core/generated'
import { orderProjects } from './chatGroups'
import { menuParts, type MenuFamily } from './menuFamilies'

// jsdom has no scrollIntoView.
const scrollToIt = (element: HTMLElement | null): void => element?.scrollIntoView?.({ block: 'nearest' })

/** No project, the projects and a new one. Its own component, so the lists are read only while the menu is open. */
export function ProjectChoices({
  menu,
  current,
  onChoose,
  onNew
}: {
  menu: MenuFamily
  current: string | undefined
  /** '' is no project. */
  onChoose(projectId: string): void
  onNew(): void
}): React.JSX.Element {
  const chats = useListChatsQuery({}).data?.chats ?? []
  const projects = useListProjectsQuery().data?.projects ?? []
  const ordered = orderProjects(chats, projects)
  const checked = ordered.find((project) => project.id === current)?.id ?? ''
  const { RadioGroup, RadioItem, Separator, Item } = menuParts(menu)
  return (
    <>
      <RadioGroup
        value={checked}
        onValueChange={(value: string) => {
          if (value !== checked) onChoose(value)
        }}
      >
        <RadioItem value="" closeOnClick>
          No project
        </RadioItem>
        {ordered.length > 0 && (
          <div className="mt-0.5 flex max-h-[148px] flex-col gap-0.5 overflow-y-auto">
            {ordered.map((project) => (
              <RadioItem
                key={project.id}
                ref={project.id === checked ? scrollToIt : undefined}
                value={project.id}
                closeOnClick
                title={project.name}
                className="shrink-0"
              >
                <span className="min-w-0 fade-cut">{project.name}</span>
              </RadioItem>
            ))}
          </div>
        )}
      </RadioGroup>
      <Separator />
      <Item onClick={onNew}>
        <Plus aria-hidden className="size-3.5 text-muted-foreground" />
        New project…
      </Item>
    </>
  )
}
