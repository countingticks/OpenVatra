import { capitalized } from '@app/lib/capitalized'
import { showMessage } from '@app/ui/messages'
import { sendErrorMessage } from './composerMachine'

/** Whether core refused with one of these codes ("chat_busy"). */
export function refusedWith(error: unknown, ...codes: string[]): boolean {
  if (typeof error !== 'object' || error === null || !('data' in error)) return false
  const { data } = error as { data?: { error?: unknown } | null }
  return typeof data?.error === 'string' && codes.includes(data.error)
}

/** Says why something the user asked for failed, in core's own words where it has any. */
export function showFailure(error: unknown): void {
  showMessage({ text: capitalized(sendErrorMessage(error)), error: true })
}
