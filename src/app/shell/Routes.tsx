import { memo } from 'react'
import { ChatScreen } from '@app/features/chat'
import { useShowWelcome } from '@app/features/models'

/** The page beside the sidebar. */
/** Memo: the sidebar and the side panel render the shell again as they start to slide, the page needn't. */
export const Routes = memo(function Routes(): React.JSX.Element {
  const showWelcome = useShowWelcome() === true
  return <ChatScreen showWelcome={showWelcome} />
})
