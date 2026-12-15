// What a motion asks of Ember's body, and the small machinery that plays a motion over time. No DOM, no timers:
// the component hands the runner the time that passed on every screen frame.

/** Where a motion wants Ember. Lengths in CSS px. */
export interface Body {
  /** Above 0 taller, below 0 flatter; 0.1 is 10%. */
  squash: number
  /** How far off the ground, during a hop. */
  lift: number
}

export function createBody(): Body {
  return { squash: 0, lift: 0 }
}

/** A motion over time: each `next(ms)` moves it on by that much. The first `next()` only starts it. */
export type Motion = Generator<void, void, number>

/** Calls `step` with 0–1 until `ms` have passed; the last call is always exactly 1. */
export function* over(ms: number, step: (k: number) => void): Motion {
  let passed = 0
  do {
    passed += yield
    step(ms > 0 ? Math.min(1, passed / ms) : 1)
  } while (passed < ms)
}

export const inOut = (k: number): number => (1 - Math.cos(Math.PI * k)) / 2
export const out = (k: number): number => 1 - (1 - k) ** 3
export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))

export interface Runner {
  readonly busy: boolean
  /** Starts a motion; refused (false) while another runs. */
  run(motion: Motion): boolean
  /** At most 50 ms count, so a paused window doesn't skip a motion. */
  step(ms: number): void
  stop(): void
}

const longestStep = 50

export function createRunner(): Runner {
  let current: Motion | null = null

  return {
    get busy() {
      return current !== null
    },
    run(motion) {
      if (current) return false
      if (motion.next().done) return true
      current = motion
      return true
    },
    step(ms) {
      if (!current) return
      if (current.next(Math.min(ms, longestStep)).done) current = null
    },
    stop() {
      current?.return()
      current = null
    }
  }
}
