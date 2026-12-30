import type { SnippetPart } from '@app/core/generated'
import { markdownText } from '@app/ui/markdownText'

/** Find's own minimum. */
const minLength = 2

/** What Find should look for in a chat that the search found by its messages; null when there is nothing to show. */
export function foundText(snippet: SnippetPart[] | undefined, query: string): string | null {
  if (snippet === undefined || snippet.length === 0) return null
  const shown = snippet.map((part) => part.text).join('')
  // As Find reads it too: a snippet is a message as written, where a phrase over a bold word has its marks in it.
  const holds = (source: string): boolean => source.toLowerCase().includes(query.toLowerCase())
  let text = query
  if (!holds(shown) && !holds(markdownText(shown))) {
    // Core finds words in any order and without diacritics, so the typed text need not be in the chat.
    text = snippet
      .filter((part) => part.match)
      .reduce((longest, part) => (part.text.length > longest.length ? part.text : longest), '')
  }
  return text.length >= minLength ? text : null
}
