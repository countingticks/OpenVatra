import { Maximize2, Minimize2 } from 'lucide-react'
import {
  expandButtonId,
  panelExpanded,
  panelToggled,
  rememberOpener,
  selectChatPanel
} from '@app/features/panel'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { Hint } from '@app/ui/Hint'
import { PanelIcon } from '@app/ui/PanelIcon'
import { iconButton } from './iconButton'
import { sidePanelShortcut } from './tabs'

/** The title bar's buttons for the chat's side panel: open or close it, and while it is open, expand or shrink it. */
export function SidePanelButtons({
  chat,
  toggleRef
}: {
  chat: string
  toggleRef: React.Ref<HTMLButtonElement>
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const { open, expanded } = useAppSelector((state) => selectChatPanel(state, chat))
  const resize = expanded ? 'Shrink side panel' : 'Expand side panel'

  return (
    <>
      {open && (
        <Hint label={resize} side="bottom">
          <button
            id={expandButtonId}
            type="button"
            aria-label={resize}
            onClick={() => dispatch(panelExpanded({ chat, expanded: !expanded }))}
            className={iconButton}
          >
            {expanded ? (
              <Minimize2 aria-hidden className="size-4" />
            ) : (
              <Maximize2 aria-hidden className="size-4" />
            )}
          </button>
        </Hint>
      )}
      <Hint label={`${open ? 'Close' : 'Open'} side panel`} shortcut={sidePanelShortcut} side="bottom">
        <button
          ref={toggleRef}
          type="button"
          aria-label="Side panel"
          aria-expanded={open}
          aria-controls="side-panel"
          aria-keyshortcuts={sidePanelShortcut}
          onClick={(event) => {
            if (!open) rememberOpener(event.currentTarget)
            dispatch(panelToggled({ chat }))
          }}
          className={iconButton}
        >
          <PanelIcon side="right" className="size-[18px]" />
        </button>
      </Hint>
    </>
  )
}
