import { describe, expect, it } from 'vitest'
import type { CatalogEntry, CatalogView } from '@app/features/models/catalogView'
import { offeredModels } from '@app/features/models/offeredModels'

function entry(
  id: string,
  needsGB: number,
  rank: number,
  fit: CatalogEntry['fit'],
  tags = ['chat']
): CatalogEntry {
  return {
    id,
    name: id,
    summary: '',
    tags,
    licence: 'MIT',
    sizeBytes: 1,
    needsGB,
    rank,
    fit,
    installed: false,
    diskShortBytes: 0
  }
}

const catalog = (entries: CatalogEntry[], recommended: string | null): CatalogView => ({
  entries,
  diskFreeBytes: null,
  recommended
})

const summary = (view: CatalogView): string[] =>
  offeredModels(view).map((offered) => `${offered.entry.id} ${offered.word}`)

describe('offeredModels', () => {
  it('names the biggest recommended model Smartest, the best of the rest Balanced and the smallest Fastest', () => {
    const view = catalog(
      [
        entry('qwen3.5-4b', 5, 20, 'fits'),
        entry('gemma-4-e4b', 7, 25, 'fits'),
        entry('qwen3.5-9b', 8, 40, 'fits'),
        entry('gemma-4-12b', 9, 45, 'fits'),
        entry('gpt-oss-20b', 14, 55, 'slower')
      ],
      'gemma-4-12b'
    )

    expect(summary(view)).toEqual(['gemma-4-12b Smartest', 'qwen3.5-9b Balanced', 'qwen3.5-4b Fastest'])
  })

  it('leaves Balanced out when two fit', () => {
    const view = catalog([entry('a', 5, 20, 'fits'), entry('b', 7, 25, 'fits')], 'b')

    expect(summary(view)).toEqual(['b Smartest', 'a Fastest'])
  })

  it('offers one model with no word when only one fits', () => {
    expect(summary(catalog([entry('a', 5, 20, 'fits')], 'a'))).toEqual(['a null'])
  })

  it('takes the slower models when none fits', () => {
    const view = catalog(
      [entry('a', 5, 20, 'slower'), entry('b', 7, 25, 'slower'), entry('c', 9, 30, 'tooBig')],
      'b'
    )

    expect(summary(view)).toEqual(['b Smartest', 'a Fastest'])
  })

  it('leaves out an entry that is not for chat', () => {
    const view = catalog(
      [entry('a', 5, 20, 'fits'), entry('code', 3, 99, 'fits', ['code']), entry('b', 7, 25, 'fits')],
      'b'
    )

    expect(summary(view)).toEqual(['b Smartest', 'a Fastest'])
  })

  it('does not offer a model as big as Smartest as Balanced or Fastest', () => {
    const view = catalog([entry('a', 7, 90, 'fits'), entry('b', 7, 25, 'fits')], 'b')

    expect(summary(view)).toEqual(['b null'])
  })

  it('offers nothing when no model is recommended', () => {
    expect(offeredModels(catalog([entry('a', 5, 20, 'fits')], null))).toEqual([])
  })
})
