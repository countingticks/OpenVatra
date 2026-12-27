import { describe, expect, it } from 'vitest'
import { findNames, usedNames } from '@app/lib/promptNames'

const names = ['summary', 'rezumă', 'usr', 'plan-b']
const combining = '/rezuma\u0306'

describe('findNames', () => {
  it.each([
    ['alone', '/summary', [{ start: 0, end: 8, name: 'summary' }]],
    ['in the middle', 'a /summary b', [{ start: 2, end: 10, name: 'summary' }]],
    ['after a line break', 'a\n/summary', [{ start: 2, end: 10, name: 'summary' }]],
    ['in capitals', '/Summary', [{ start: 0, end: 8, name: 'summary' }]],
    ['before a full stop', '/summary.', [{ start: 0, end: 8, name: 'summary' }]],
    ['before a bracket and a full stop', '/summary).', [{ start: 0, end: 8, name: 'summary' }]],
    ['with a combining mark', combining, [{ start: 0, end: combining.length, name: 'rezumă' }]],
    [
      'twice',
      '/summary /plan-b',
      [
        { start: 0, end: 8, name: 'summary' },
        { start: 9, end: 16, name: 'plan-b' }
      ]
    ]
  ])('finds a name %s', (_, text, found) => {
    expect(findNames(text, names)).toEqual(found)
  })

  it.each([
    'and/or',
    '1/2',
    '/usr/bin',
    '/summary-x',
    '/unknown',
    '(/summary)',
    "/summary's",
    '/ summary',
    ''
  ])('finds nothing in "%s"', (text) => {
    expect(findNames(text, names)).toEqual([])
  })
})

describe('usedNames', () => {
  it('gives each name once, in the order of its first use', () => {
    expect(usedNames('/plan-b /summary /PLAN-B', names)).toEqual(['plan-b', 'summary'])
  })

  it('gives none for a text without one', () => {
    expect(usedNames('and/or', names)).toEqual([])
  })
})
