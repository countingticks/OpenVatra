import type { SnippetPart } from '@app/core/generated'

/** Find's own minimum. */
const minLength = 2

/** What Find should look for in a chat that the search found by its messages; null when there is nothing to show. */
export function foundText(snippet: SnippetPart[] | undefined, query: string): string | null {
  if (snippet === undefined || snippet.length === 0) return null
  const shown = snippet.map((part) => part.text).join('')
  let text = query
  if (!shown.toLowerCase().includes(query.toLowerCase())) {
    // Core finds words in any order and without diacritics, so the typed text need not be in the chat.
    text = snippet
      .filter((part) => part.match)
      .reduce((longest, part) => (part.text.length > longest.length ? part.text : longest), '')
  }
  return text.length >= minLength ? text : null
}
