// What a motion asks of Ember's body, and the small machinery that plays a motion over time. No DOM, no timers:
// the component hands the runner the time that passed on every screen frame.
import type { Look } from './animation'

/** Where a motion wants Ember. Lengths in CSS px. */
export interface Body {
  /** Above 0 taller, below 0 flatter; 0.1 is 10%. */
  squash: number
  /** How far off the ground, during a hop. */
  lift: number
  /** Where Ember should be, from home; y 0 stands on the message box, below 0 is above it. r in degrees. */
  x: number
  y: number
  r: number
  /** How far the sidebar pushed it along the box, on top of x. */
  shove: number
  /** What shows: follows x, y, r. */
  shown: { x: number; y: number; r: number }
  /** Where it looks on a trip; null: the player's own rule. */
  eyes: Look | null
  /** Leaves no trail: something carries it. */
  quiet: boolean
  /** Its face and shape, for the player. */
  shut: boolean
  lean: -1 | 0 | 1
  /** 0 whole, 1 gone, pixel by pixel. */
  gone: number
  /** 1 whole, 0 nothing, from the ground up. */
  rise: number
}

export function createBody(): Body {
  return {
    squash: 0,
    lift: 0,
    x: 0,
    y: 0,
    r: 0,
    shove: 0,
    shown: { x: 0, y: 0, r: 0 },
    eyes: null,
    quiet: false,
    shut: false,
    lean: 0,
    gone: 0,
    rise: 1
  }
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

/** Like `over`, and the step also gets how many ms it is long, for what eases by time (`approach`). */
export function* overBy(ms: number, step: (k: number, dms: number) => void): Motion {
  let before = 0
  yield* over(ms, (k) => {
    step(k, (k - before) * ms)
    before = k
  })
}

export const inOut = (k: number): number => (1 - Math.cos(Math.PI * k)) / 2
export const out = (k: number): number => 1 - (1 - k) ** 3
export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value))
/** How far `k` is from `from` to `to`, 0–1. */
export const part = (k: number, from: number, to: number): number => clamp((k - from) / (to - from), 0, 1)
/** `from` moved towards `to` by `ms` of a decay with this time constant (ms): frame-rate independent easing. */
export const approach = (from: number, to: number, ms: number, time: number): number =>
  to + (from - to) * Math.exp(-ms / time)

/**
 * Acts once for each full `ms` that passed, the first after `ms`. `passed` is the time since the phase began; a frame that
 * spans several periods acts several times. Each phase makes its own.
 */
export function every(ms: number): (passed: number, act: () => void) => void {
  let done = 0
  return (passed, act) => {
    const due = Math.floor(passed / ms + 1e-9)
    while (done < due) {
      done++
      act()
    }
  }
}

/** 0 to 1, a little past 1 on the way: 1 + 2.4(k-1)³ + 1.4(k-1)². */
export const back = (k: number): number => 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2

/** 0 to 1 that speeds up, holds one speed and slows down; never faster than 1.25 times the average. */
export const glide = (k: number): number =>
  k < 0.2 ? 3.125 * k * k : k < 0.8 ? 1.25 * (k - 0.1) : 1 - 3.125 * (1 - k) ** 2

/** The squash fades by this time constant (ms) once no motion holds it. */
const squashTime = 85
/** Below this much squash, Ember is drawn upright. */
export const squashRest = 0.002

/** Lets the squash fade; a motion that sets it afterwards still gets its exact value. */
export function fadeSquash(body: Body, ms: number): void {
  body.squash *= Math.exp(-ms / squashTime)
  if (Math.abs(body.squash) < squashRest) body.squash = 0
}

/**
 * Moves `shown` towards the wanted place (30 ms; at once while held) and, when free, lets `r` come to rest. True while
 * anything still moves, the squash included (`fadeSquash`).
 */
export function follow(body: Body, ms: number, how: 'held' | 'trip' | 'free'): boolean {
  const share = how === 'held' ? 1 : 1 - Math.exp(-ms / 30)
  const { shown } = body
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.05
  shown.x = near(shown.x, body.x) ? body.x : shown.x + (body.x - shown.x) * share
  shown.y = near(shown.y, body.y) ? body.y : shown.y + (body.y - shown.y) * share
  shown.r = near(shown.r, body.r) ? body.r : shown.r + (body.r - shown.r) * share
  if (how === 'free') body.r = Math.abs(body.r) < 0.05 ? 0 : body.r * Math.exp(-ms / 80)
  return shown.x !== body.x || shown.y !== body.y || shown.r !== body.r || body.r !== 0 || body.squash !== 0
}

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
