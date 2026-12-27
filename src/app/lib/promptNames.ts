/** A saved prompt's `/name` in a text: its UTF-16 places, the `/` included, and the name as the list has it. */
export interface FoundName {
  start: number
  end: number
  name: string
}

// A name ends the word it stands in, but for closing punctuation: `/usr/bin` and `/summary's` have none.
const word = /(?<=^|\s)\/([\p{L}\p{M}\p{N}-]+)(?=[.,;:!?)]*(?:\s|$))/gu

// NFC: a letter typed with a combining mark is the same letter as in the file's name.
const plain = (name: string): string => name.normalize('NFC').toLowerCase()

/** The saved prompts a text names, in order. The only finder: what it finds is what is highlighted and what is sent. */
export function findNames(text: string, names: readonly string[]): FoundName[] {
  if (names.length === 0 || !text.includes('/')) return []
  const known = new Map(names.map((name) => [plain(name), name]))
  return Array.from(text.matchAll(word)).flatMap((found) => {
    const name = known.get(plain(found[1]))
    return name === undefined ? [] : [{ start: found.index, end: found.index + found[0].length, name }]
  })
}

/** The saved prompts a text names, each once, in the order of their first use. */
export function usedNames(text: string, names: readonly string[]): string[] {
  return [...new Set(findNames(text, names).map(({ name }) => name))]
}
