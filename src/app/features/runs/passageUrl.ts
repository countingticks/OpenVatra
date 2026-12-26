import type { AnswerLink } from '@app/core/generated'

// A link to a passage of a web page by a text fragment, or to a page of a PDF. A browser finds a term only inside one block and at whole
// words, so the marks and line breaks that core's extractor writes (core/internal/web/extract.go) are cut away.

/** Windows doesn't open much longer addresses. */
const maxLength = 2000
/** A shorter block, such as a table's header cell, would be found in the page's menu. */
const minBlockWords = 4
const termWords = 8

interface Block {
  text: string
  words: { from: number; to: number }[]
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

function blockOf(line: string): Block {
  const text = line.replace(/^\s*(#{1,6}|-) /, '').trim()
  const words = Array.from(segmenter.segment(text))
    .filter((part) => part.isWordLike)
    .map((part) => ({ from: part.index, to: part.index + part.segment.length }))
  return { text, words }
}

/** Words `from` to `to` of a block, with what stands between them; negative counts are from the end. */
function term({ text, words }: Block, from: number, to?: number): string {
  const taken = words.slice(from, to)
  return text.slice(taken[0].from, taken[taken.length - 1].to)
}

// A "-" has a meaning of its own in a text fragment.
const encoded = (value: string): string => encodeURIComponent(value).replace(/-/g, '%2D')

/** `url` with a text fragment, by which the browser scrolls to `passage` and marks it; `url` itself when none can be made. */
export function passageUrl(url: string, passage: string): string {
  const all = passage.split(/[\n\t]/).map(blockOf)
  let blocks = all.filter((block) => block.words.length >= minBlockWords)
  if (blocks.length === 0) {
    const longest = all.reduce((best, block) => (block.words.length > best.words.length ? block : best))
    if (longest.words.length === 0) return url
    blocks = [longest]
  }

  const first = blocks[0]
  const whole = blocks.length === 1 && first.words.length <= 2 * termWords
  const start = `text=${encoded(whole ? term(first, 0) : term(first, 0, termWords))}`
  // The start alone still finds the place when the end is gone from the page, or is a word core cut in half.
  const fragments = whole
    ? [start]
    : (() => {
        const both = `${start},${encoded(term(blocks[blocks.length - 1], -termWords))}`
        return [`${both}&${start}`, both, start]
      })()

  const [address] = url.split(':~:')
  const base = address + (address.includes('#') ? '' : '#') + ':~:'
  const fitting = fragments.find((fragment) => base.length + fragment.length <= maxLength)
  return fitting === undefined ? url : base + fitting
}

/** The address a link to a web page opens: at its page in a PDF, else at the passage. */
export function linkUrl(url: string, link: Pick<AnswerLink, 'text' | 'page'>): string {
  if (link.page === undefined) return passageUrl(url, link.text)
  // A PDF viewer does nothing with a text fragment.
  return `${url.split('#', 1)[0]}#page=${link.page}`
}
