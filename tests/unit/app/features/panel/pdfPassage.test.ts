import { describe, expect, it } from 'vitest'
import { pagePassages, placeOnPage, type PagePassage } from '@app/features/panel/pdfPassage'

const pages = [
  'Fill the stove with wood.\nOpen the lower vent.',
  // A line that looks like a header, but not the next one.
  'As shown before:\n\n--- Page 9 ---\nClose the vent.',
  'Empty the ash pan.'
]
const stored = pages.map((page, i) => `--- Page ${i + 1} ---\n${page}`).join('\n\n')

/** The passage from the start of one text to the end of another. */
function between(first: string, last = first): PagePassage[] {
  const at = stored.indexOf(first)
  return pagePassages(stored, { at, len: stored.indexOf(last, at) + last.length - at })
}
const part = (page: number, text: string): PagePassage => {
  const from = pages[page - 1].indexOf(text)
  return { page, from, to: from + text.length, text }
}

describe('pagePassages', () => {
  it.each([
    ['on the first page', between('Fill the stove'), [part(1, 'Fill the stove')]],
    ['on a later page', between('ash pan'), [part(3, 'ash pan')]],
    [
      'over two pages, without the header between them',
      between('Open the', 'As shown'),
      [part(1, 'Open the lower vent.'), part(2, 'As shown')]
    ],
    [
      'over a line that looks like a header',
      between('before:', 'Close'),
      [part(2, 'before:\n\n--- Page 9 ---\nClose')]
    ],
    ['only of a header', between('--- Page 2 ---'), []]
  ])('cuts a passage %s', (_name, passages, expected) => {
    expect(passages).toEqual(expected)
  })

  it('has none for a text without pages', () => {
    expect(pagePassages('Just a text.', { at: 0, len: 4 })).toEqual([])
  })
})

describe('placeOnPage', () => {
  const passage = part(1, 'stove with wood.\nOpen')

  it('is the same place while the page reads the same', () => {
    expect(placeOnPage(pages[0], passage)).toEqual({ from: passage.from, to: passage.to })
  })

  it.each([
    ['other spaces', '  Fill the  stove with\nwood. Open the lower vent.', 'stove with\nwood. Open'],
    ['a space less', 'Fill the stove withwood. Open the lower vent.', 'stove withwood. Open'],
    ['more before it', 'Page one. Fill the stove with wood.\nOpen the lower vent.', 'stove with wood.\nOpen']
  ])('is found by its words on a page with %s', (_name, text, expected) => {
    const place = placeOnPage(text, passage)
    expect(text.slice(place?.from, place?.to)).toBe(expected)
  })

  it('is null on a page without it', () => {
    expect(placeOnPage('Empty the ash pan.', passage)).toBeNull()
  })
})
