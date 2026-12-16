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

/** A stretch of a text: plain, or the part of a fresh piece that lies in it. */
export type TextPart = string | { from: number; age: number; text: string }

/** Cuts a text that starts at `start` along the fresh pieces; null when none lies in it. */
export function cutFresh(value: string, start: number, fresh: readonly FreshText[]): TextPart[] | null {
  const parts: TextPart[] = []
  let done = 0
  for (const piece of fresh) {
    const from = Math.max(done, piece.from - start)
    const to = Math.min(value.length, piece.to - start)
    if (from >= to) continue
    if (from > done) parts.push(value.slice(done, from))
    parts.push({ from: piece.from, age: piece.age, text: value.slice(from, to) })
    done = to
  }
  if (done === 0) return null
  if (done < value.length) parts.push(value.slice(done))
  return parts
}
