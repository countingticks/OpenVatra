/** A piece of a growing text that came out less than `fadeMs` ago. */
export interface FreshText {
  /** Offset in the whole text, included. */
  from: number
  /** Excluded. */
  to: number
  /** Milliseconds since it came out. */
  age: number
}

/** How long a fresh piece fades in; the same as `[data-fresh]` in globals.css. */
export const fadeMs = 450
