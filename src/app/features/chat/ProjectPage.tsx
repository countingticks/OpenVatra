import { useEffect, useId, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { flushSync } from 'react-dom'
import { isCoreUnavailable } from '@app/core/baseQuery'
import {
  useListChatsQuery,
  useListProjectsQuery,
  useUpdateProjectMutation,
  type ChatItem,
  type ProjectItem
} from '@app/core/generated'
import { projectPanelKey } from '@app/features/panel'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { Button } from '@app/ui/button'
import { InstructionsField } from '@app/ui/InstructionsField'
import { OverlayScroll } from '@app/ui/OverlayScroll'
import { relativeTime } from '@app/ui/relativeTime'
import { SettingGroup } from '@app/ui/SettingGroup'
import { useNow } from '@app/ui/useNow'
import { DeleteProjectDialog } from './DeleteProjectDialog'
import { DropFrame } from './DropFrame'
import { ProjectFiles } from './ProjectFiles'
import { ProjectMenu } from './ProjectMenu'
import { ProjectNameField } from './ProjectNameField'
import { useProjectUploads } from './projectUploads'
import { TitleRow } from './TitleRow'

const shownAtFirst = 5
const rowClass =
  '-mx-2.5 flex min-h-9 w-[calc(100%+20px)] items-center gap-2.5 rounded-md px-2.5 text-left text-[13.5px] outline-hidden hover:bg-hover-fill focus-visible:bg-focus-fill'

function ProjectChats({ chats }: { chats: ChatItem[] }): React.JSX.Element {
  const dispatch = useAppDispatch()
  const now = useNow()
  const [all, setAll] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const shown = all ? chats : chats.slice(0, shownAtFirst)
  const hidden = chats.length - shown.length

  function showAll(): void {
    flushSync(() => setAll(true))
    // The button that had the focus is gone: it goes to the first row that came.
    list.current?.querySelectorAll('button')[shownAtFirst]?.focus()
  }

  if (chats.length === 0) return <p className="py-2 text-[13px] text-muted-foreground">No chats yet</p>
  return (
    <>
      <ul ref={list}>
        {shown.map((chat) => {
          const state = chat.activeRun?.state
          const filed =
            chat.pinnedAt !== undefined ? 'Pinned · ' : chat.archivedAt !== undefined ? 'Archived · ' : ''
          return (
            <li key={chat.id}>
              <button
                type="button"
                title={chat.title}
                onClick={() => dispatch(navigated({ tab: 'chat', chatId: chat.id }))}
                className={rowClass}
              >
                {/* The spaces keep its parts separate words in the button's name. */}
                <span className="min-w-0 truncate">{chat.title}</span>{' '}
                {(state === 'queued' || state === 'running') && (
                  <span className="grid size-3 shrink-0 place-items-center">
                    <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-primary" />
                    <span className="sr-only">answering</span>
                  </span>
                )}{' '}
                <span className="ml-auto shrink-0 text-[12.5px] text-muted-foreground tabular-nums">
                  {filed}
                  {relativeTime(chat.updatedAt, now)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {hidden > 0 && (
        <Button variant="ghost" size="sm" className="-ml-2.5 text-muted-foreground" onClick={showAll}>
          Show {hidden} more
        </Button>
      )}
    </>
  )
}

/** The name after which the menu stands, or the field that renames it. */
function Title({ project }: { project: ProjectItem }): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)

  useEffect(() => {
    if (editing || !refocus.current) return
    refocus.current = false
    trigger.current?.focus()
  }, [editing])

  return (
    <>
      {editing ? (
        <ProjectNameField
          project={project}
          onDone={(viaKey) => {
            refocus.current = viaKey
            setEditing(false)
          }}
          className="w-full max-w-[480px] rounded-sm bg-background px-1.5 py-0.5 text-sm font-medium ring-2 ring-ring outline-none [-webkit-app-region:no-drag]"
        />
      ) : (
        <>
          <h1 title={project.name} className="min-w-0 truncate text-sm font-medium">
            {project.name}
          </h1>
          {/* The row is part of the title bar's drag region, where Windows would take the click. */}
          <ProjectMenu
            project={project}
            triggerRef={trigger}
            onRename={() => setEditing(true)}
            onDelete={() => setConfirming(true)}
            triggerClassName="ml-1 hover:bg-accent hover:text-foreground [-webkit-app-region:no-drag]"
          />
        </>
      )}
      <DeleteProjectDialog project={project} open={confirming} onOpenChange={setConfirming} />
    </>
  )
}

function Instructions({ project }: { project: ProjectItem }): React.JSX.Element {
  const id = useId()
  const hintId = useId()
  const [updateProject] = useUpdateProjectMutation()
  const [failed, setFailed] = useState(false)

  function save(instructions: string): void {
    setFailed(false)
    updateProject({ id: project.id, body: { instructions } })
      .unwrap()
      .catch((error: unknown) => {
        setFailed(true)
        console.error('Could not save the instructions', error)
      })
  }

  return (
    <SettingGroup
      title="Instructions"
      action={
        <p id={hintId} className="text-[12.5px] text-muted-foreground">
          Added to every chat in this project
        </p>
      }
    >
      <label htmlFor={id} className="sr-only">
        Instructions
      </label>
      <InstructionsField id={id} value={project.instructions} describedBy={hintId} onCommit={save} />
      {failed && (
        <p role="alert" className="mt-1 text-xs text-destructive select-text">
          Couldn&apos;t save. Try again.
        </p>
      )}
    </SettingGroup>
  )
}

/** A project's own page. Nothing is drawn while core's lists load: they take a few milliseconds. */
export function ProjectPage({ projectId }: { projectId: string }): React.JSX.Element {
  const dispatch = useAppDispatch()
  const projects = useListProjectsQuery()
  const chats = useListChatsQuery({})
  const { add } = useProjectUploads(projectId)
  const panel = projectPanelKey(projectId)
  const project = projects.data?.projects.find((item) => item.id === projectId)

  if (project === undefined) {
    // One made a moment ago may be in the list that is on its way. Before core is there, nothing has failed yet.
    const settled = !projects.isFetching && !isCoreUnavailable(projects.error)
    return (
      <div className="flex h-full flex-col">
        <TitleRow panel={panel} />
        {settled && (
          <div className="grid flex-1 place-content-center justify-items-center gap-3 px-7 text-muted-foreground">
            {projects.data === undefined ? (
              <p>Projects couldn&apos;t be loaded</p>
            ) : (
              <>
                <p>This project doesn&apos;t exist anymore.</p>
                <Button variant="outline" onClick={() => dispatch(navigated({ tab: 'chat' }))}>
                  New chat
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <DropFrame
      label="Drop files to add them to this project"
      onDrop={add}
      className="relative flex h-full flex-col"
    >
      <TitleRow panel={panel}>
        <Title key={project.id} project={project} />
      </TitleRow>
      <OverlayScroll className="min-h-0 flex-1" viewport={{ className: 'h-full px-7 pt-3 pb-12' }}>
        <div className="mx-auto max-w-[720px]">
          {(chats.data !== undefined || !chats.isFetching) && (
            <>
              <SettingGroup
                title="Chats"
                action={
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => dispatch(navigated({ tab: 'chat', projectId, newChat: true }))}
                  >
                    <Plus aria-hidden />
                    New chat
                  </Button>
                }
              >
                {chats.data === undefined ? (
                  <p className="py-2 text-[13px] text-muted-foreground">Chats couldn&apos;t be loaded</p>
                ) : (
                  <ProjectChats chats={chats.data.chats.filter((chat) => chat.projectId === projectId)} />
                )}
              </SettingGroup>
              <Instructions key={project.id} project={project} />
              <ProjectFiles projectId={projectId} />
            </>
          )}
        </div>
      </OverlayScroll>
    </DropFrame>
  )
}
