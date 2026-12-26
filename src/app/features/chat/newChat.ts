// Where New chat leads: into the project of what is open, so a chat started there belongs with it.
import { coreApi } from '@app/core/coreApi'
import type { AppDispatch, RootState } from '@app/store/store'
import { navigated } from '@app/store/uiSlice'

/** The project of what is open; none for a temporary chat, and none for a project that isn't in the list. */
function openProject(state: RootState): string | undefined {
  const route = state.ui.route
  if (route.tab !== 'chat' || route.temporary) return undefined
  const { chatId } = route
  let { projectId } = route
  if (chatId) {
    const listed = coreApi.endpoints.listChats
      .select({})(state)
      .data?.chats.find(({ id }) => id === chatId)
    projectId = (listed ?? coreApi.endpoints.getChat.select({ id: chatId })(state).data?.chat)?.projectId
  }
  const projects = coreApi.endpoints.listProjects.select()(state).data?.projects
  return projects?.find(({ id }) => id === projectId)?.id
}

export function openNewChat(): (dispatch: AppDispatch, getState: () => RootState) => void {
  return (dispatch, getState) => {
    const projectId = openProject(getState())
    dispatch(navigated(projectId ? { tab: 'chat', projectId, newChat: true } : { tab: 'chat' }))
  }
}
