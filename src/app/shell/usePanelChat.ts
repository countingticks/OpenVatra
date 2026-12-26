import { useShowWelcome } from '@app/features/models'
import { selectShownChat } from '@app/features/panel'
import { useAppSelector } from '@app/store/hooks'

/** Whose side panel is on screen: the chat's id, newChatKey or a project page's key; null outside the Chat tab and on the welcome page. */
export function usePanelChat(): string | null {
  const chat = useAppSelector(selectShownChat)
  return useShowWelcome() === true ? null : chat
}
