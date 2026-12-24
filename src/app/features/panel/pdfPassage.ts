// Where a passage of a PDF's stored text is on its pages. Pure.
import type { PanelPlace } from './panelSlice'

/** The part of a passage on one page (from 1); `from` and `to` are in the page's own text. */
export interface PagePassage {
  page: number
  from: number
  to: number
  text: string
}

/** Where each page's text is in the stored text, which readPdfText (features/chat) puts together. */
function pageStretches(stored: string): { from: number; to: number }[] {
  const pages: { from: number; to: number }[] = []
  // A line of a page can look like a header, so only the next number counts.
  for (let at = 0; ;) {
    const number = pages.length + 1
    const header = `${number === 1 ? '' : '\n\n'}--- Page ${number} ---\n`
    const start = number === 1 ? (stored.startsWith(header) ? 0 : -1) : stored.indexOf(header, at)
    if (pages.length > 0) pages[pages.length - 1].to = start === -1 ? stored.length : start
    if (start === -1) return pages
    at = start + header.length
    pages.push({ from: at, to: at })
  }
}

/** The passage cut at the page headers, which belong to no page. */
export function pagePassages(stored: string, place: PanelPlace): PagePassage[] {
  const end = place.at + place.len
  return pageStretches(stored).flatMap((page, index) => {
    const from = Math.max(place.at, page.from)
    const to = Math.min(end, page.to)
    const text = stored.slice(from, to)
    return from < to && text.trim() !== ''
      ? [{ page: index + 1, from: from - page.from, to: to - page.from, text }]
      : []
  })
}

/** The text without white space, and where each character that is left was. */
function squeezed(text: string): { text: string; at: number[] } {
  const at: number[] = []
  let left = ''
  for (let i = 0; i < text.length; i++) {
    if (/\s/.test(text[i])) continue
    left += text[i]
    at.push(i)
  }
  return { text: left, at }
}

/**
 * Where the passage is in the text the page gives now. Another version of pdf.js may put the spaces elsewhere: then it is
 * the first place with the same words. Null when the page hasn't got it.
 */
export function placeOnPage(pageText: string, passage: PagePassage): { from: number; to: number } | null {
  const { from, to, text } = passage
  if (pageText.slice(from, to) === text) return { from, to }
  const wanted = squeezed(text).text
  const page = squeezed(pageText)
  const start = wanted === '' ? -1 : page.text.indexOf(wanted)
  if (start === -1) return null
  return { from: page.at[start], to: page.at[start + wanted.length - 1] + 1 }
}
