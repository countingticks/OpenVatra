// The whole app's zoom: its steps and its keys. No Electron imports but types, so it's unit-testable.
import type { Input } from 'electron'
import type { ZoomAction } from '../shared/ipc'

export const zoomSteps = [0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]

/** The next step above or below `now`, which need not be a step itself (a value typed into the file). */
export function zoomed(now: number, action: ZoomAction): number {
  if (action === 'reset') return 1
  const next =
    action === 'in'
      ? zoomSteps.find((step) => step > now + 0.001)
      : zoomSteps.findLast((step) => step < now - 0.001)
  return next ?? now
}

/** Which zoom a key press asks for, on any keyboard layout; null when it isn't a zoom key. */
export function zoomKey({
  type,
  key,
  code,
  control,
  shift,
  alt,
  meta
}: Pick<Input, 'type' | 'key' | 'code' | 'control' | 'shift' | 'alt' | 'meta'>): ZoomAction | null {
  // With Alt it is AltGr, which types characters on many keyboards.
  if (type !== 'keyDown' || !control || alt || meta) return null
  // QWERTZ and the keypad have `+` by itself; Shift+0 there types `=`, so that isn't it.
  if (key === '+' || (key === '=' && !shift)) return 'in'
  if (key === '-' && !shift) return 'out'
  // AZERTY types `à` on the 0 key.
  if (key === '0' || (code === 'Digit0' && !shift)) return 'reset'
  return null
}
