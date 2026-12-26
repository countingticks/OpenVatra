import { memo, useState } from 'react'
import { Plus, Search, Settings, SquarePen } from 'lucide-react'
import { ChatList, NewProjectDialog, openNewChat } from '@app/features/chat'
import { cn } from '@app/lib/utils'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { Hint } from '@app/ui/Hint'
import { sidebarCurrent } from '@app/ui/sidebarStyles'
import { navigated, paletteToggled, selectRoute, settingsOpened } from '@app/store/uiSlice'
import { newChatShortcut, paletteShortcut, settingsShortcut } from './shortcuts'

const focusFill = 'focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden'
const rowClass = cn('flex h-8 items-center gap-2.5 rounded-sm px-2.5 text-left', focusFill)
const rowIdle = 'text-sidebar-foreground hover:bg-sidebar-accent/60'

/** What the sidebar holds. Memo: it stays the same while the sidebar slides, and rendering every chat delays the slide. */
export const SidebarColumn = memo(function SidebarColumn(): React.JSX.Element {
  // A yes or no, not the route: the column must not render at each move between two chats.
  const newChatOpen = useAppSelector((state) => {
    const route = selectRoute(state)
    if (route.tab !== 'chat' || route.temporary || route.chatId) return false
    return !route.projectId || !!route.newChat
  })
  const [naming, setNaming] = useState(false)
  const dispatch = useAppDispatch()

  return (
    // Starts 52px down: the title bar (40px) lies over the top of the sidebar.
    <div className="sidebar-column flex h-full w-56 flex-col gap-0.5 px-2.5 pt-[52px] pb-3">
      <nav aria-label="Main" className="flex flex-col gap-0.5 pb-[18px]">
        <Hint label="New chat" shortcut={newChatShortcut} side="right">
          <button
            type="button"
            aria-current={newChatOpen ? 'page' : undefined}
            aria-keyshortcuts={newChatShortcut}
            onClick={() => dispatch(openNewChat())}
            className={cn(rowClass, newChatOpen ? sidebarCurrent : rowIdle)}
          >
            <SquarePen aria-hidden className="size-4" />
            New chat
          </button>
        </Hint>
        <Hint label="Search" shortcut={paletteShortcut} side="right">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-keyshortcuts={paletteShortcut}
            onClick={() => dispatch(paletteToggled())}
            className={cn(rowClass, rowIdle)}
          >
            <Search aria-hidden className="size-4" />
            Search
          </button>
        </Hint>
        <Hint label="New project" side="right">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setNaming(true)}
            className={cn(rowClass, rowIdle)}
          >
            <Plus aria-hidden className="size-4" />
            New project
          </button>
        </Hint>
      </nav>
      <NewProjectDialog
        open={naming}
        onOpenChange={setNaming}
        onCreated={({ id }) => dispatch(navigated({ tab: 'chat', projectId: id }))}
      />

      {/* The chats scroll under the rows above; the gear below stays at the bottom. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ChatList />
      </div>

      {/* Settings is a dialog, not a page, so it's a row at the bottom (design decision). */}
      <Hint label="Settings" shortcut={settingsShortcut} side="right">
        <button
          type="button"
          aria-haspopup="dialog"
          aria-keyshortcuts={settingsShortcut}
          onClick={() => dispatch(settingsOpened())}
          className={cn(
            'mt-1.5 flex h-[34px] items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[13.5px] text-sidebar-foreground hover:bg-sidebar-accent',
            focusFill
          )}
        >
          <Settings aria-hidden className="size-4" />
          Settings
        </button>
      </Hint>
    </div>
  )
})
