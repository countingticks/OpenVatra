import { useState } from 'react'
import { Plus } from 'lucide-react'
import { PromptRow } from './PromptRow'
import { Button } from '@app/ui/button'
import { SettingGroup } from '@app/ui/SettingGroup'
import { SettingRow } from '@app/ui/SettingRow'
import { useListPromptsQuery, type PromptItem } from '@app/core/generated'
import { usePlatform } from '@app/platform/usePlatform'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { promptsPageOpened, selectPromptsPage } from '@app/store/uiSlice'
import { cn } from '@app/lib/utils'

const groups = [
  {
    persona: false,
    title: 'Prompts',
    add: 'New prompt',
    hint: 'Type / in the message box to use one',
    none: 'No prompts yet'
  },
  {
    persona: true,
    title: 'Personas',
    add: 'New persona',
    hint: 'Instructions a chat can take, chosen in the model menu',
    none: 'No personas yet'
  }
]

/** Settings → Prompts: the saved prompts and personas, which are files of the user's. */
export function PromptsSection(): React.JSX.Element {
  const dispatch = useAppDispatch()
  const page = useAppSelector(selectPromptsPage)
  // Files change outside the app, so a kept answer is only what to show while core is asked again.
  const { data, isError, refetch } = useListPromptsQuery(undefined, { refetchOnMountOrArgChange: true })
  // Which way the page last moved; null for the page the section first shows, which only fades in with the section.
  const [seen, setSeen] = useState<{ page: typeof page; slide: 'right' | 'left' | null }>({
    page,
    slide: null
  })
  if (seen.page !== page) setSeen({ page, slide: page.page === 'list' ? 'left' : 'right' })

  const slide =
    seen.slide === 'right'
      ? 'animate-in duration-180 ease-(--panel-ease) fade-in-0 slide-in-from-right-3'
      : seen.slide === 'left'
        ? 'animate-in duration-180 ease-(--panel-ease) fade-in-0 slide-in-from-left-3'
        : undefined

  if (page.page !== 'list') return <div key="editor" className={cn('flex flex-col', slide)} />

  // Nothing while the first answer is on its way: empty groups would say there are no prompts.
  if (!data && !isError) return <div className="flex flex-col" />

  return (
    <div key="list" className={cn('flex flex-col', slide)}>
      {data ? (
        groups.map((group) => (
          <PromptGroup
            key={group.title}
            {...group}
            prompts={data.prompts.filter((prompt) => prompt.persona === group.persona)}
            onNew={() => dispatch(promptsPageOpened({ page: 'new', persona: group.persona }))}
            onOpen={(name) => dispatch(promptsPageOpened({ page: 'edit', name }))}
          />
        ))
      ) : (
        <div role="alert" className="flex items-center justify-center gap-2 py-6 text-sm">
          <span className="text-muted-foreground">Prompts couldn&apos;t be loaded</span>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      )}
      <PromptFiles />
    </div>
  )
}

function PromptGroup({
  title,
  add,
  hint,
  none,
  prompts,
  onNew,
  onOpen
}: {
  title: string
  add: string
  hint: string
  none: string
  prompts: PromptItem[]
  onNew: () => void
  onOpen: (name: string) => void
}): React.JSX.Element {
  return (
    <SettingGroup
      title={title}
      action={
        <Button variant="ghost" size="sm" className="-mr-2.5 text-muted-foreground" onClick={onNew}>
          <Plus aria-hidden />
          {add}
        </Button>
      }
    >
      <p className="mb-1 text-[12.5px] text-muted-foreground">{hint}</p>
      {prompts.length > 0 ? (
        <ul className="flex flex-col">
          {prompts.map((prompt) => (
            <PromptRow key={prompt.name} prompt={prompt} onOpen={() => onOpen(prompt.name)} />
          ))}
        </ul>
      ) : (
        <p className="py-3 text-[13px] text-muted-foreground">{none}</p>
      )}
    </SettingGroup>
  )
}

/** The way to the folder, where there is one to open. */
function PromptFiles(): React.JSX.Element | null {
  const { files } = usePlatform()
  const [failed, setFailed] = useState(false)
  if (!files) return null

  async function open(): Promise<void> {
    setFailed(false)
    try {
      await files?.openFolder('prompts')
    } catch {
      setFailed(true)
    }
  }

  return (
    <SettingGroup title="Files">
      <SettingRow
        label="Folder"
        hint="Each prompt is a Markdown file that other editors can change too"
        message={
          failed
            ? { text: 'That folder could not be opened.', role: 'alert', tone: 'destructive' }
            : undefined
        }
      >
        <Button variant="outline" size="sm" aria-label="Open the prompts folder" onClick={() => void open()}>
          Open folder
        </Button>
      </SettingRow>
    </SettingGroup>
  )
}
