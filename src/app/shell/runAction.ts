import { showMessage } from '@app/ui/messages'

/** Runs an action of the window or the app. A failure goes to the log (main copies page errors there) and on screen. */
export function runAction(
  action: () => Promise<void>,
  text = "That didn't work. The log file has the details."
): void {
  action().catch((error: unknown) => {
    console.error('Window action failed', error)
    showMessage({ text, error: true })
  })
}
