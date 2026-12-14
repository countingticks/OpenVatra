import { describe, expect, it } from 'vitest'
import { rowsThatFit } from '@app/features/models/listPages'

describe('rowsThatFit', () => {
  it.each([
    [286, 44, 8, false, 5],
    [386, 44, 8, false, 8],
    [352, 44, 8, false, 8],
    [351, 44, 8, false, 7],
    [86, 44, 8, false, 3],
    [472, 52, 10, true, 8],
    [600, 52, 10, true, 10]
  ])('room %i of %ipx rows, %i in all, more %s: %i rows', (room, rowHeight, total, more, rows) => {
    expect(rowsThatFit(room, rowHeight, total, more)).toBe(rows)
  })
})
