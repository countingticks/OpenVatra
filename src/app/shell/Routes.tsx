import { memo } from 'react'
import { AutomationsScreen } from '@app/features/automations'
import { ChatScreen } from '@app/features/chat'
import { CodeScreen } from '@app/features/code'
import { useShowWelcome } from '@app/features/models'
import { useAppSelector } from '@app/store/hooks'
import { selectActiveTab } from '@app/store/uiSlice'

/** The open tab's content. Each module replaces its placeholder when it arrives. */
/** Memo: the sidebar and the side panel render the shell again as they start to slide, the page needn't. */
export const Routes = memo(function Routes(): React.JSX.Element {
  const showWelcome = useShowWelcome() === true
  switch (useAppSelector(selectActiveTab)) {
    case 'chat':
      return <ChatScreen showWelcome={showWelcome} />
    case 'code':
      return <CodeScreen />
    case 'automations':
      return <AutomationsScreen />
  }
})
