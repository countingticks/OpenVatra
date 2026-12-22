import type { Attachment } from '@app/core/generated'

// Core's numbers (budget.NewWindow): the room for the answer is a quarter of the context, at most this.
const MAX_ANSWER_ROOM = 4096

/** The ids of the files core would search instead of sending whole, in a message with these files (budget.MarkSearched). */
export function searchedFiles(files: Attachment[], contextSize: number | null | undefined): Set<string> {
  const searched = new Set<string>()
  if (!contextSize) return searched
  const room = contextSize - Math.min(Math.floor(contextSize / 4), MAX_ANSWER_ROOM)
  let left = Math.floor(room / 2)
  const texts = files.filter((file) => file.kind === 'text').sort((a, b) => a.tokens - b.tokens)
  for (const file of texts) {
    if (file.tokens <= left) left -= file.tokens
    else searched.add(file.id)
  }
  return searched
}
