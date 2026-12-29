// Runs before every test file.
import '@testing-library/jest-dom/vitest'
import { act, cleanup, configure, getConfig } from '@testing-library/react'
import { afterAll, afterEach, vi } from 'vitest'
import { clearMessages } from '@app/ui/messages'

// A failed query normally prints every accessible role and the whole DOM: over a thousand lines for one
// test. `npm run check` only shows the end of a failing step, so there the real message would be cut off;
// keep just its first lines. Plain `npm test` still prints everything.
const shortElementError = (message: string | null): Error => {
  const error = new Error((message ?? '').split('\n').slice(0, 6).join('\n'))
  error.name = 'TestingLibraryElementError'
  // Leave this helper out of the stack, so the report points at the failing line of the test.
  Error.captureStackTrace(error, shortElementError)
  return error
}
if (process.env.CHECK_QUIET) configure({ getElementError: shortElementError })

// findBy and waitFor answer once an element is drawn, which on a busy PC is before its effects ran. Base UI's menus and
// tooltips listen from an effect on, so a test's next click went unheard (twice on `main`). No hand is that quick: let
// the effects run first.
const { asyncWrapper } = getConfig()
configure({
  asyncWrapper: async (wait) => {
    const found = await asyncWrapper(wait)
    if (typeof document !== 'undefined') await act(async () => {})
    return found
  }
})

// jsdom can't draw on a canvas: getContext returns null after logging a "Not implemented" error. Return null
// quietly instead, so components with a canvas (imageFile.ts) render without noise. Tests that need
// drawing hand in their own fake context.
if (typeof HTMLCanvasElement !== 'undefined') {
  HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
}

// Unmount whatever a test rendered, so tests never see each other's leftovers.
afterEach(() => {
  cleanup()
  clearMessages()
  // Fakes put on window (like fetch from renderWithStore) never leak into the next test.
  vi.unstubAllGlobals()
  // Nor does the app's motion decision on <html> (set by App, or by a test). Node-only test files have no document.
  if (typeof document !== 'undefined') document.documentElement.removeAttribute('data-motion')
})

// The store tells its subscribers on the next frame, with a timer as a fallback, and RTK Query dispatches from timers
// of its own up to a minute later. One that fires after the file's jsdom is gone throws, which fails the whole run.
// So when a file ends, let the last frame run and cancel the timers still waiting. The frame function is taken here,
// before a test can put its own in place. A frame asked for under fake timers and never run leaves jsdom's frames
// stopped for the rest of the file, so a timer, later than any frame that still comes, ends the wait too.
if (typeof window !== 'undefined') {
  const nextFrame = window.requestAnimationFrame.bind(window)
  const realSetTimeout = globalThis.setTimeout
  const timers = new Set<ReturnType<typeof setTimeout>>()
  globalThis.setTimeout = new Proxy(globalThis.setTimeout, {
    apply(target, self, args) {
      const timer = Reflect.apply(target, self, args) as ReturnType<typeof setTimeout>
      timers.add(timer)
      return timer
    }
  })
  afterAll(async () => {
    await new Promise<void>((done) => {
      nextFrame(() => done())
      realSetTimeout(done, 100)
    })
    for (const timer of timers) clearTimeout(timer)
  })
}
