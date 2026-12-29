import { showMessage } from '@app/ui/messages'

/** Copies the text of a menu's row. It says itself when that fails: the row under the menu is about other actions. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch (error) {
    console.error('Could not copy', error)
    showMessage({ text: "Couldn't copy", error: true })
  }
}
