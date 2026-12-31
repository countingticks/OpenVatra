import type { AppDispatch } from '@app/store/store'
import { coreApi } from './coreApi'

/**
 * A model put in the models folder by hand sends no event and nothing watches the folder, so the list is read again
 * whenever the window gets the focus. Core reads a file's header only when the file changed. Known limit: a file
 * still being copied may show as unreadable; the next focus corrects it.
 */
export function followModelsFolder(dispatch: AppDispatch): void {
  // For the window's life. Without a connection the list isn't subscribed, so core isn't asked.
  window.addEventListener('focus', () => dispatch(coreApi.util.invalidateTags(['models'])))
}
