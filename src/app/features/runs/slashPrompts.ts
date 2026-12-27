import type { PromptItem } from '@app/core/generated'

/** The word starting with a `/` that the caret is in. */
export interface SlashWord {
  start: number
  end: number
  /** As names are written, without the `/`; '' after a bare one. */
  name: string
}

/** The `/word` at the caret, whole, where a prompt's name would count (findNames); null elsewhere. */
export function slashWord(text: string, caret: number): SlashWord | null {
  const before = /(?<=^|\s)\/[\p{L}\p{M}\p{N}-]*$/u.exec(text.slice(0, caret))
  if (before === null) return null
  const rest = /^[\p{L}\p{M}\p{N}-]*/u.exec(text.slice(caret))?.[0] ?? ''
  const end = caret + rest.length
  if (!/^[.,;:!?)]*(?:\s|$)/.test(text.slice(end))) return null
  // NFC: a letter typed with a combining mark is the same letter as in the file's name.
  const name = text
    .slice(before.index + 1, end)
    .normalize('NFC')
    .toLowerCase()
  return { start: before.index, end, name }
}

/** By name: those that start with it, then those that hold it. */
export function matchPrompts(prompts: readonly PromptItem[], name: string): PromptItem[] {
  return [
    ...prompts.filter((prompt) => prompt.name.startsWith(name)),
    ...prompts.filter((prompt) => !prompt.name.startsWith(name) && prompt.name.includes(name))
  ]
}

/** What a pick of the prompt `name` puts in place of a word, and where the caret goes after it. */
export function pickName(
  text: string,
  word: SlashWord,
  name: string
): { from: number; to: number; insert: string; caret: number } {
  const next = text.slice(word.end, word.end + 1)
  const lineEnds = next === '' || next === '\n' || next === '\r'
  const insert = lineEnds ? `/${name} ` : `/${name}`
  // Behind the space that is there already; before punctuation, behind the name.
  const past = !lineEnds && /\s/.test(next) ? 1 : 0
  return { from: word.start, to: word.end, insert, caret: word.start + insert.length + past }
}
