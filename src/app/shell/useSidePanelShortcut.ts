// Ctrl+Shift+B opens or closes the open chat's side panel from anywhere.
import { useEffect } from 'react'
import { panelToggled, rememberOpener, selectChatPanel } from '@app/features/panel'
import { useAppDispatch, useAppSelector } from '@app/store/hooks'
import { dialogOpen } from '@app/ui/dialogOpen'

/** `chat`: whose panel; null while there is none, and the shortcut does nothing. */
export function useSidePanelShortcut(chat: string | null): void {
  const dispatch = useAppDispatch()
  const open = useAppSelector((state) => chat !== null && selectChatPanel(state, chat).open)

  useEffect(() => {
    if (chat === null) return
    function onKeyDown(event: KeyboardEvent): void {
      if (chat === null || !event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey) return
      // By letter, not key position, so it's Ctrl+Shift+B on any keyboard layout.
      if (event.key.toLowerCase() !== 'b' || dialogOpen()) return
      event.preventDefault()
      if (!open) rememberOpener(document.activeElement as HTMLElement | null)
      dispatch(panelToggled({ chat }))
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [chat, open, dispatch])
}
