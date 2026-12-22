import { describe, expect, it } from 'vitest'
import type { Attachment } from '@app/core/generated'
import { searchedFiles } from '@app/features/chat/searchedFiles'

const file = (id: string, tokens: number, kind: Attachment['kind'] = 'text'): Attachment => ({
  id,
  kind,
  mime: kind === 'text' ? 'text/plain' : 'image/png',
  name: id,
  size: 1,
  tokens
})

describe('searchedFiles', () => {
  // Context 8,192 leaves half of the room, 3,072 tokens; 65,536 leaves 30,720.
  it.each([
    ['a file that just fits', [file('a', 3072)], 8192, []],
    ['a file one token too long', [file('a', 3073)], 8192, ['a']],
    ['the smallest first', [file('a', 2500), file('b', 1000)], 8192, ['a']],
    ['an image, of any size', [file('i', 100_000, 'image'), file('a', 3072)], 8192, []],
    ['an unknown context', [file('a', 100_000)], null, []],
    ['a context of 0', [file('a', 100_000)], 0, []],
    ['a large context', [file('a', 30_000)], 65_536, []]
  ])('%s', (_name, files, contextSize, expected) => {
    expect([...searchedFiles(files, contextSize)]).toEqual(expected)
  })
})
