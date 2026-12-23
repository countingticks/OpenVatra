import { useCallback } from 'react'
import { flushSync } from 'react-dom'
import type { Attachment } from '@app/core/generated'
import { useAppDispatch } from '@app/store/hooks'
import { focusContent, rememberOpener } from './panelFocus'
import { fileShown, newChatKey, panelFile, type PanelPlace } from './panelSlice'

/** Opens an attached file in the chat's side panel, at a passage or as it is; `from` gets the focus back. */
export function useShowFile(
  chatId: string | undefined
): (file: Attachment, place: PanelPlace | null, from: HTMLElement) => void {
  const dispatch = useAppDispatch()
  return useCallback(
    (file, place, from) => {
      rememberOpener(from)
      flushSync(() => dispatch(fileShown({ chat: chatId ?? newChatKey, file: panelFile(file), place })))
      // Also when the panel was open already.
      focusContent()
    },
    [chatId, dispatch]
  )
}
