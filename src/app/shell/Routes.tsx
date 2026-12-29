import { memo } from 'react'
import { ChatScreen } from '@app/features/chat'
import { useShowWelcome } from '@app/features/models'

/**
 * The page beside the sidebar. Memo: the shell renders again when the sidebar or the side panel opens or closes, the page
 * needn't.
 */
export const Routes = memo(function Routes(): React.JSX.Element {
  const showWelcome = useShowWelcome() === true
  return <ChatScreen showWelcome={showWelcome} />
})
