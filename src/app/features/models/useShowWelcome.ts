import { selectConnection } from '@app/core/connectionSlice'
import { useListModelsQuery } from '@app/core/generated'
import { useCoreState } from '@app/core/useCoreState'
import { useAppSelector } from '@app/store/hooks'

/** No chat model is installed. null until core is ready and has listed the models. */
export function useShowWelcome(): boolean | null {
  const coreState = useCoreState()
  const connection = useAppSelector(selectConnection)
  const { data } = useListModelsQuery(undefined, { skip: connection === null })
  // Only once core is up and has listed the models: before that the list is empty just because nobody has answered
  // yet, and the welcome page would flash over the chat (and its model button) at every start.
  if (coreState?.status !== 'ready' || data === undefined) return null
  return data.models.every((model) => model.kind !== 'chat')
}
