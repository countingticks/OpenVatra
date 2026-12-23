import { Settings } from 'lucide-react'
import { ChatList } from '@app/features/chat'
import { cn } from '@app/lib/utils'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { Hint } from '@app/ui/Hint'
import { sidebarCurrent, sidebarIdle } from '@app/ui/sidebarStyles'
import { selectActiveTab, settingsOpened, tabSelected } from '@app/store/uiSlice'
import type { SidebarState } from './useFloatingSidebar'
import { settingsShortcut, sidebarId, tabs } from './tabs'

const focusFill = 'focus-visible:bg-focus-fill focus-visible:text-foreground focus-visible:outline-hidden'

export function Sidebar({
  state,
  overPanel
}: {
  state: SidebarState
  /** The side panel covers the whole chat: floating, the sidebar shows over it. */
  overPanel: boolean
}): React.JSX.Element {
  const activeTab = useAppSelector(selectActiveTab)
  const dispatch = useAppDispatch()

  return (
    // The panel slides closed (styles/globals.css). Closed, it's inert: out of the Tab order and hidden from
    // screen readers, not just invisible. The inner column keeps its width so nothing reflows while it moves. The
    // floating states keep the panel at width 0 and draw the column over the content (styles/globals.css).
    <div
      id={sidebarId}
      data-state={state}
      inert={state === 'closed' || state === 'leaving'}
      className={cn(
        'sidebar-panel relative w-56 shrink-0 bg-sidebar text-sidebar-foreground data-[state=closed]:w-0 data-[state=closed]:overflow-hidden data-[state=floating]:w-0 data-[state=leaving]:w-0 data-[state=open]:overflow-hidden data-[state=open]:border-r data-[state=open]:border-sidebar-border',
        overPanel ? 'z-[18]' : 'z-[15]'
      )}
    >
      {/* Starts 52px down: the title bar (40px) lies over the top of the sidebar. */}
      <div className="sidebar-column flex h-full w-56 flex-col gap-0.5 px-2.5 pt-[52px] pb-3">
        <nav aria-label="Main" className="flex flex-col gap-0.5">
          {/* Buttons, not links: switching tabs doesn't load a page. aria-current marks the open one. */}
          {tabs.map((tab) => (
            <Hint key={tab.id} label={tab.label} shortcut={tab.shortcut} side="right">
              <button
                type="button"
                aria-current={tab.id === activeTab ? 'page' : undefined}
                aria-keyshortcuts={tab.shortcut}
                onClick={() => dispatch(tabSelected(tab.id))}
                className={cn(
                  'flex h-8 items-center gap-2.5 rounded-sm px-2.5 text-left',
                  focusFill,
                  tab.id === activeTab ? sidebarCurrent : sidebarIdle
                )}
              >
                <tab.icon aria-hidden className="size-4" />
                {tab.label}
              </button>
            </Hint>
          ))}
        </nav>

        {/* The chats scroll under the tabs; the gear below stays at the bottom. */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ChatList />
        </div>

        {/* Settings is a dialog, not a page, so it's a row at the bottom rather than a tab (design decision). */}
        <Hint label="Settings" shortcut={settingsShortcut} side="right">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-keyshortcuts={settingsShortcut}
            onClick={() => dispatch(settingsOpened())}
            className={cn(
              'mt-1.5 flex h-[34px] items-center gap-2.5 rounded-[7px] px-2.5 text-left text-[13.5px] text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground',
              focusFill
            )}
          >
            <Settings aria-hidden className="size-4" />
            Settings
          </button>
        </Hint>
      </div>
    </div>
  )
}
