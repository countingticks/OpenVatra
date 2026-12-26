import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useListChatsQuery, useListProjectsQuery, type ChatItem } from '@app/core/generated'
import { projectPanelKey } from '@app/features/panel'
import { useAppDispatch } from '@app/store/hooks'
import { navigated } from '@app/store/uiSlice'
import { Button } from '@app/ui/button'
import { OverlayScroll } from '@app/ui/OverlayScroll'
import { relativeTime } from '@app/ui/relativeTime'
import { SettingGroup } from '@app/ui/SettingGroup'
import { useNow } from '@app/ui/useNow'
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

/** A project's own page. Nothing is drawn while core's lists load: they take a few milliseconds. */
export function ProjectPage({ projectId }: { projectId: string }): React.JSX.Element {
  const dispatch = useAppDispatch()
  const projects = useListProjectsQuery()
  const chats = useListChatsQuery({})
  const panel = projectPanelKey(projectId)
  const project = projects.data?.projects.find((item) => item.id === projectId)

  if (project === undefined) {
    // One made a moment ago may be in the list that is on its way. Before core is there, nothing has failed yet.
    const { error } = projects
    const unavailable = error !== undefined && 'status' in error && error.status === 'CORE_UNAVAILABLE'
    const settled = !projects.isFetching && !projects.isUninitialized && !unavailable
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
    <div className="flex h-full flex-col">
      <TitleRow panel={panel}>
        <h1 title={project.name} className="min-w-0 truncate text-sm font-medium">
          {project.name}
        </h1>
      </TitleRow>
      <OverlayScroll className="min-h-0 flex-1" viewport={{ className: 'h-full px-7 pt-3 pb-12' }}>
        <div className="mx-auto max-w-[720px]">
          {(chats.data !== undefined || !chats.isFetching) && (
            <SettingGroup title="Chats">
              {chats.data === undefined ? (
                <p className="py-2 text-[13px] text-muted-foreground">Chats couldn&apos;t be loaded</p>
              ) : (
                <ProjectChats chats={chats.data.chats.filter((chat) => chat.projectId === projectId)} />
              )}
            </SettingGroup>
          )}
        </div>
      </OverlayScroll>
    </div>
  )
}
