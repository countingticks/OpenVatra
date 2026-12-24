import { expect, it, vi } from 'vitest'

// The store holds on to jsdom's own requestAnimationFrame, which fake timers don't replace.
const frame = window.requestAnimationFrame.bind(window)

// What this guards is the end of the file: without its fallback, the hook in tests/setup.ts would time out.
it('a file can end with a frame left under fake timers', () => {
  const ran = vi.fn()
  vi.useFakeTimers()
  frame(ran)
  vi.useRealTimers()
  expect(ran).not.toHaveBeenCalled()
})
