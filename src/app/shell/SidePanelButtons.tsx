import { memo } from 'react'
import { panelToggled, rememberOpener, selectChatPanel } from '@app/features/panel'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { Hint } from '@app/ui/Hint'
import { iconButton } from '@app/ui/iconButton'
import { PanelIcon } from '@app/ui/PanelIcon'
import { sidePanelShortcut } from './shortcuts'

/** The title bar's button that opens and closes the chat's side panel. */
export const SidePanelButtons = memo(function SidePanelButtons({
  chat,
  toggleRef
}: {
  chat: string
  toggleRef: React.Ref<HTMLButtonElement>
}): React.JSX.Element {
  const dispatch = useAppDispatch()
  const { open } = useAppSelector((state) => selectChatPanel(state, chat))

  return (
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
  )
})
