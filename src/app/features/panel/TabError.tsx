import { useEffect } from 'react'
import { useAppDispatch } from '@app/store/hooks'
import { Button } from '@app/ui/button'
import { contentId, focusContent, focusLost } from './panelFocus'
import { panelClosed, type PanelTab } from './panelSlice'
import { tabId } from './tabNames'

/** What stands in the tab panel's place when drawing the tab failed. */
export function TabError({ chat, tab }: { chat: string; tab: PanelTab }): React.JSX.Element {
  const dispatch = useAppDispatch()

  // What had the focus may be gone with the tab's content; without one, Esc would not reach the panel.
  useEffect(() => {
    if (focusLost()) focusContent()
  }, [])

  return (
    <div
      id={contentId}
      role="tabpanel"
      aria-labelledby={tabId(tab.key)}
      tabIndex={0}
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-auto p-6 text-center text-[13px] text-muted-foreground"
    >
      <div role="alert" className="flex max-w-full flex-col gap-1">
        <h2 className="text-sm font-medium text-foreground">Something went wrong here</h2>
        <p className="wrap-anywhere">
          This tab couldn&apos;t be shown. The rest of the app still works, and the details are in the log
          file.
        </p>
      </div>
      <Button variant="outline" onClick={() => dispatch(panelClosed({ chat }))}>
        Close
      </Button>
    </div>
  )
}
