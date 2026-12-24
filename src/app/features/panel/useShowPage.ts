import { useCallback } from 'react'
import { usePlatform } from '@app/platform/usePlatform'
import { useAppDispatch } from '@app/store/hooks'
import { rememberOpener } from './panelFocus'
import { newChatKey, pageShown } from './panelSlice'

/** Opens a web page in the chat's side panel; `from` gets the focus back. Undefined on a host without web pages. */
export function useShowPage(
  chatId: string | undefined
): ((url: string, from: HTMLElement) => void) | undefined {
  const dispatch = useAppDispatch()
  const { browser } = usePlatform()
  const show = useCallback(
    (url: string, from: HTMLElement) => {
      rememberOpener(from)
      // Main gives the page the focus.
      dispatch(pageShown({ chat: chatId ?? newChatKey, url }))
    },
    [chatId, dispatch]
  )
  return browser ? show : undefined
}
