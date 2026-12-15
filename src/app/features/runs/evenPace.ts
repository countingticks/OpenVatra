// Lets a text that arrives in lumps out word by word. Pure: the caller brings the clock (useEvenText).
import { fadeMs, type FreshText } from '@app/ui/freshText'

export interface Pace {
  /** The text as of the last step. */
  text: string
  /** How far the pace is, in characters, with fractions. */
  at: number
  /** How much of the text is out; always at the end of a word. */
  shown: number
  /** Milliseconds since the text last changed. */
  quiet: number
  fresh: FreshText[]
}

export const startPace: Pace = { text: '', at: 0, shown: 0, quiet: 0, fresh: [] }

/** While more text comes, the pace covers the rest in about this long: far behind is fast, close is slow. */
const catchUpMs = 250
/** After this long without new text, the last word counts as whole. */
const quietMs = 300
/** A longer run without a word end (an address, a hash) doesn't wait for it. */
const maxWord = 24
/** A longer first text was there before the window opened. */
const maxFirst = 200

const spaceRe = /\s/
// Scripts written without spaces: every character is a word of its own.
const noSpacesRe = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}]/u
const markRe = /^\p{M}/u

/** Whether cutting at `i` would split a surrogate pair. */
function insidePair(text: string, i: number): boolean {
  return /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(Math.max(0, i - 1), i + 1))
}

function endsWord(text: string, i: number): boolean {
  if (i <= 0 || insidePair(text, i)) return false
  if (spaceRe.test(text[i - 1])) return i === text.length || !spaceRe.test(text[i])
  const character = insidePair(text, i - 1) ? text.slice(i - 2, i) : text[i - 1]
  // A vowel sign or tone mark belongs to the character before it.
  return noSpacesRe.test(character) && !markRe.test(text.slice(i, i + 2))
}

/** The end of the word `at` is in; the word's start while its end hasn't arrived. `whole`: the text's end is an end. */
function wordEnd(text: string, at: number, whole: boolean): number {
  const pos = Math.floor(at)
  let start = pos
  while (start > 0 && pos - start <= maxWord && !endsWord(text, start)) start--
  let end = Math.min(pos + 1, text.length)
  while (end < text.length && end - start <= maxWord && !endsWord(text, end)) end++
  if (end - start > maxWord) return insidePair(text, pos) ? pos - 1 : pos
  return end < text.length || whole || endsWord(text, end) ? end : start
}

/** `elapsed`: ms since the last step. `left`: ms until all of it must be out; null while the answer is being written. */
export function stepPace(pace: Pace, text: string, elapsed: number, left: number | null): Pace {
  const length = text.length
  if (pace.text === '' && length > maxFirst) {
    return { text, at: length, shown: length, quiet: 0, fresh: [] }
  }
  if (!text.startsWith(pace.text)) {
    const shown = Math.min(pace.shown, length)
    return {
      text,
      at: Math.min(pace.at, length),
      shown: insidePair(text, shown) ? shown - 1 : shown,
      quiet: 0,
      fresh: []
    }
  }

  const quiet = text === pace.text ? pace.quiet + elapsed : 0
  const share = Math.min(1, elapsed / (left === null ? catchUpMs : Math.max(left, 1)))
  const moved = pace.at + (length - pace.at) * share
  const at = length - moved < 1 ? length : moved
  const shown = Math.max(pace.shown, wordEnd(text, at, left !== null || quiet >= quietMs))

  const fresh = pace.fresh
    .map((piece) => ({ ...piece, age: piece.age + elapsed }))
    .filter((piece) => piece.age < fadeMs)
  if (shown > pace.shown) fresh.push({ from: pace.shown, to: shown, age: 0 })
  return { text, at, shown, quiet, fresh }
}
