import { describe, expect, it } from 'vitest'
import type { SnippetPart } from '@app/core/generated'
import { foundText } from '@app/shell/foundText'

const marked = (word: string): SnippetPart[] => [
  { text: 'the ', match: false },
  { text: word, match: true },
  { text: ' crossing', match: false }
]
const zebra = marked('zebra')

describe('foundText', () => {
  it.each([
    ['no snippet', undefined, 'zebra', null],
    ['an empty snippet', [], 'zebra', null],
    ['the query as typed', zebra, 'zebra', 'zebra'],
    ['a part of a word', zebra, 'zeb', 'zeb'],
    ['another case', zebra, 'ZEBRA', 'ZEBRA'],
    ['words in another order', zebra, 'crossing zebra', 'zebra'],
    [
      'a phrase that runs over a bold word',
      [
        { text: 'use ', match: false },
        { text: '**bold** text', match: true }
      ],
      'bold text',
      'bold text'
    ],
    ['a word without its diacritics', marked('mașina'), 'masina', 'mașina'],
    [
      'the longest marked part, the first of equals',
      [
        { text: 'ab', match: true },
        { text: ' cdef ', match: true },
        { text: 'ghijkl', match: true },
        { text: ' and a much longer unmarked part', match: false }
      ],
      'zz',
      ' cdef '
    ],
    ['a part of one character', marked('a'), 'zz', null]
  ])('reads %s', (_name, snippet, query, expected) => {
    expect(foundText(snippet, query)).toBe(expected)
  })
})
