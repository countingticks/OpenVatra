import { act } from '@testing-library/react'
import { vi } from 'vitest'

/** The callbacks of the ResizeObservers that are watching right now. */
const watching = new Set<() => void>()

/**
 * Gives every list this much room (jsdom has no layout): the scroller is `room + 14` px high and every top is 0. Call
 * it before rendering, and again to resize. The caller restores the spy; tests/setup.ts unstubs the observer.
 */
export function layoutRoom(room: number): void {
  // With a height the dialog's scroll area looks for running animations, which jsdom doesn't have.
  Element.prototype.getAnimations ??= () => []
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(room + 14)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly callback: () => void
      constructor(callback: () => void) {
        this.callback = callback
      }
      observe(): void {
        watching.add(this.callback)
      }
      unobserve(): void {
        watching.delete(this.callback)
      }
      disconnect(): void {
        watching.delete(this.callback)
      }
    }
  )
  act(() => {
    for (const callback of [...watching]) callback()
  })
}
